(async () => {
    const me = await guard('customer');
    if (!me) return;
    new QRCode($('qr'), { text: me.id, width: 196, height: 196 });

    let loadTimer = null;
    let isLoading = false;
    let reloadQueued = false;

    async function scheduleLoad() {
        clearTimeout(loadTimer);
        loadTimer = setTimeout(() => {
            load().catch(() => { /* toast already shown by run() */ });
        }, 120);
    }

    async function load() {
        if (isLoading) {
            reloadQueued = true;
            return;
        }
        isLoading = true;
        try {
        const [p, s, catalog, visits] = await Promise.all([
            run(sb.from('profiles')
                .select('id, email, full_name, phone, role, stamps, total_visits, rewards')
                .eq('id', me.id)
                .maybeSingle()),
            run(sb.from('settings').select('*').eq('id', 1).maybeSingle()),
            run(sb.from('rewards_catalog')
                .select('id, name, description, cost_stamps, is_active, sort_order')
                .eq('is_active', true)
                .order('sort_order', { ascending: true })
                .order('cost_stamps', { ascending: true })),
            run(sb.from('visit_requests').select('*').eq('customer_id', me.id)
                .order('created_at', { ascending: false }).limit(50)),
        ]);
        if (!p) return;

        const baseGoal = Math.max(1, Number(s?.stamps_required) || 5);
        const rewards = catalog || [];
        const currentStamps = Math.max(0, Number(p.stamps) || 0);
        const totalVisits = getProfileTotalVisits(p);
        const displayName = p.full_name || p.email || 'Member';
        const hasPending = (visits || []).some((v) => v.status === 'pending');

        // Next affordable/upcoming reward from catalog
        const affordable = rewards.filter((r) => currentStamps >= r.cost_stamps);
        const nextReward = rewards.find((r) => r.cost_stamps > currentStamps) || null;
        const cardTarget = nextReward ? nextReward.cost_stamps : (rewards[rewards.length - 1]?.cost_stamps || baseGoal);
        const tier = getTierInfo(totalVisits, baseGoal, nextReward?.name || s?.reward_name || 'Free reward');

        // Name Tag + Lifetime Rank (STRICTLY from total_visits)
        $('avatar').textContent = getInitials(displayName);
        $('avatar').className = `avatar ${tier.current.avatarClass}`;
        $('name').textContent = displayName;
        const displayEmail = p.email && !p.email.endsWith('@emloyalty.local') ? p.email : '';
        $('member-sub').textContent = [p.phone, displayEmail].filter(Boolean).join(' • ') || 'EM Loyalty Member';
        $('tier-badge').textContent = tier.current.name;
        $('tier-badge').className = `badge ${tier.current.badgeClass}`;
        $('tier-total-stamps').textContent = `${totalVisits} lifetime visit${totalVisits === 1 ? '' : 's'}`;
        if (window.pulseOnChange) {
            pulseOnChange($('tier-badge'), tier.current.name);
            pulseOnChange($('tier-total-stamps'), totalVisits);
        }
        $('tier-bar').style.width = `${tier.progressPct}%`;
        if (tier.next) {
            $('tier-next-label').textContent = `Progress to ${tier.next.name}`;
            $('tier-hint').textContent = `${tier.remaining} more visit${tier.remaining === 1 ? '' : 's'} to unlock ${tier.next.name} tier.`;
        } else {
            $('tier-next-label').textContent = 'Highest tier unlocked';
            $('tier-hint').textContent = 'You have reached VIP status — thank you for your loyalty!';
        }

        // Spendable Stamps Balance Card
        const stampSlots = Math.min(15, Math.max(5, cardTarget));
        const shownStamps = Math.min(stampSlots, currentStamps);
        const cyclePct = Math.min(100, Math.round((currentStamps / Math.max(1, cardTarget)) * 100));
        $('pending-notice').classList.toggle('hidden', !hasPending);
        $('reward-pill').textContent = `${currentStamps} stamp${currentStamps === 1 ? '' : 's'}`;
        $('reward-pill').className = `badge ${affordable.length > 0 ? 'badge-success' : 'badge-gold'}`;
        if (window.pulseOnChange) pulseOnChange($('reward-pill'), currentStamps);
        $('card-sub').textContent = nextReward
            ? `Next reward: ${nextReward.name} (${nextReward.cost_stamps} stamps)`
            : 'All catalog rewards are currently within reach!';
        $('stamps').innerHTML = Array.from({ length: stampSlots }, (_, i) =>
            `<div class="stamp ${i < shownStamps ? 'filled' : ''}">${i < shownStamps ? '★' : i + 1}</div>`).join('');
        $('bar').style.width = `${cyclePct}%`;
        $('cycle-pct').textContent = `${cyclePct}%`;
        $('status').textContent = `${currentStamps} spendable stamp${currentStamps === 1 ? '' : 's'}` +
            (nextReward ? ` • ${nextReward.cost_stamps - currentStamps} to ${nextReward.name}` : '');

        const banner = $('reward-banner');
        banner.classList.toggle('ready', affordable.length > 0);
        if (affordable.length > 0) {
            $('reward-banner-title').textContent = `${affordable.length} reward${affordable.length === 1 ? '' : 's'} ready to redeem`;
            $('reward-banner-sub').textContent = 'Show your QR code to the cashier to redeem from the catalog. Your rank stays intact.';
            $('reward-banner-badge').textContent = 'Available';
            $('reward-banner-badge').className = 'badge badge-success';
        } else if (nextReward) {
            const left = Math.max(0, nextReward.cost_stamps - currentStamps);
            $('reward-banner-title').textContent = `${left} more stamp${left === 1 ? '' : 's'} to ${nextReward.name}`;
            $('reward-banner-sub').textContent = 'Collect stamps on every approved visit to unlock rewards.';
            $('reward-banner-badge').textContent = 'In progress';
            $('reward-banner-badge').className = 'badge badge-gold';
        } else {
            $('reward-banner-title').textContent = `${currentStamps} stamps collected`;
            $('reward-banner-sub').textContent = 'New rewards will appear in the catalog soon.';
            $('reward-banner-badge').textContent = 'Ready';
            $('reward-banner-badge').className = 'badge badge-gold';
        }

        // Rewards Catalog
        $('catalog-summary').textContent = `${affordable.length} available`;
        $('catalog-summary').className = `badge ${affordable.length > 0 ? 'badge-success' : 'badge-gold'}`;
        $('catalog').innerHTML = rewards.map((r) => {
            const canAfford = currentStamps >= r.cost_stamps;
            const left = Math.max(0, r.cost_stamps - currentStamps);
            const pct = Math.min(100, Math.round((currentStamps / Math.max(1, r.cost_stamps)) * 100));
            return `
                <article class="catalog-card ${canAfford ? 'available' : ''}">
                    <div class="catalog-head">
                        <div class="catalog-title">${esc(r.name)}</div>
                        <span class="badge ${canAfford ? 'badge-success' : 'badge-gold'}">
                            ${canAfford ? 'Available' : `${left} left`}
                        </span>
                    </div>
                    ${r.description ? `<p class="catalog-desc">${esc(r.description)}</p>` : ''}
                    <div class="progress"><span style="width:${pct}%"></span></div>
                    <div class="catalog-meta">
                        <span class="catalog-cost">${r.cost_stamps} stamp${r.cost_stamps === 1 ? '' : 's'}</span>
                        <span>${canAfford ? 'Ready at checkout' : `${pct}%`}</span>
                    </div>
                </article>`;
        }).join('') || '<div class="empty-state">No rewards available right now. Check back soon!</div>';
        if (window.revealStagger) revealStagger($('catalog'), '.catalog-card', 'customer-catalog');

        // Lifetime Rank Roadmap (STRICTLY from total_visits)
        $('roadmap-summary').textContent = `${tier.current.name} Tier`;
        $('roadmap-summary').className = `badge ${tier.current.badgeClass}`;
        $('roadmap').innerHTML = tier.milestones.map((m, idx) => {
            const unlocked = totalVisits >= m.min;
            const isCurrent = idx === tier.currentIndex;
            const stateClass = unlocked ? (isCurrent ? 'unlocked current' : 'unlocked') : '';
            const stateLabel = isCurrent
                ? 'Current tier'
                : unlocked
                    ? 'Unlocked'
                    : `${Math.max(0, m.min - totalVisits)} visits away`;
            return `
                <article class="milestone ${stateClass}">
                    <div class="milestone-head">
                        <span class="badge ${m.badgeClass}">${esc(m.name)}</span>
                        <span class="milestone-stamps">${m.min}+ visits</span>
                    </div>
                    <div class="milestone-title">${esc(m.name)}</div>
                    <p class="milestone-reward">${esc(m.reward)}</p>
                    <div class="milestone-status">${esc(stateLabel)}</div>
                </article>`;
        }).join('');
        if (window.revealStagger) revealStagger($('roadmap'), '.milestone', 'customer-roadmap');

        // Recent Activity / Visit Log
        $('visit-count').textContent = `${(visits || []).length} visit${(visits || []).length === 1 ? '' : 's'}`;
        $('history').innerHTML = (visits || []).map((v) => `
            <li>
                <div class="list-item-text">
                    <div class="list-item-title">Visit stamp request</div>
                    <small>${esc(when(v.created_at))}${v.decided_at ? ` • Decided ${esc(when(v.decided_at))}` : ''}</small>
                </div>
                ${renderStatusBadge(v.status)}
            </li>`).join('')
            || '<li class="empty-state">No visits yet. Show your QR code on your next visit to earn your first stamp.</li>';
        if (window.revealStagger) revealStagger($('history'), 'li', 'customer-history');
        } finally {
            isLoading = false;
            if (reloadQueued) {
                reloadQueued = false;
                scheduleLoad();
            }
        }
    }

    const channel = sb.channel('me')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles', filter: `id=eq.${me.id}` }, scheduleLoad)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'visit_requests', filter: `customer_id=eq.${me.id}` }, scheduleLoad)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'rewards_catalog' }, scheduleLoad)
        .subscribe();

    window.addEventListener('pagehide', () => sb.removeChannel(channel), { once: true });

    load().catch(() => { /* toast already shown by run() */ }).finally(() => {
        if (window.markPageReady) markPageReady();
    });
})();
