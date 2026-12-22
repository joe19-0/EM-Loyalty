(async () => {
    const me = await guard('customer');
    if (!me) return;
    new QRCode($('qr'), { text: me.id, width: 196, height: 196 });

    async function load() {
        const [p, s, visits] = await Promise.all([
            run(sb.from('profiles').select('*').eq('id', me.id).maybeSingle()),
            run(sb.from('settings').select('*').eq('id', 1).maybeSingle()),
            run(sb.from('visit_requests').select('*').eq('customer_id', me.id)
                .order('created_at', { ascending: false }).limit(50)),
        ]);
        if (!p || !s) return;

        const required = Math.max(1, Number(s.stamps_required) || 10);
        const rewardName = s.reward_name || 'Free reward';
        const displayName = p.full_name || p.email || 'Member';
        const hasPending = visits.some((v) => v.status === 'pending');
        const currentStamps = Math.max(0, Number(p.stamps) || 0);
        const totalVisits = getProfileTotalVisits(p);
        const rewardCount = Math.max(0, Number(p.rewards) || 0);
        const tier = getTierInfo(totalVisits, required, rewardName);

        // Name Tag + Lifetime Tier (based on total_visits, never decremented on redemption)
        $('avatar').textContent = getInitials(displayName);
        $('avatar').className = `avatar ${tier.current.avatarClass}`;
        $('name').textContent = displayName;
        $('member-sub').textContent = [p.phone, p.email].filter(Boolean).join(' • ') || 'EM Loyalty Member';
        $('tier-badge').textContent = tier.current.name;
        $('tier-badge').className = `badge ${tier.current.badgeClass}`;
        $('tier-total-stamps').textContent = `${totalVisits} lifetime visit${totalVisits === 1 ? '' : 's'}`;
        $('tier-bar').style.width = `${tier.progressPct}%`;
        if (tier.next) {
            $('tier-next-label').textContent = `Progress to ${tier.next.name}`;
            $('tier-hint').textContent = `${tier.remaining} more visit${tier.remaining === 1 ? '' : 's'} to unlock ${tier.next.name} tier.`;
        } else {
            $('tier-next-label').textContent = 'Highest tier unlocked';
            $('tier-hint').textContent = 'You have reached VIP status — thank you for your loyalty!';
        }

        // Digital Stamp Card (redeeming spends stamps only)
        const shownStamps = Math.min(required, currentStamps);
        const cyclePct = Math.min(100, Math.round((currentStamps / required) * 100));
        $('pending-notice').classList.toggle('hidden', !hasPending);
        $('card-sub').textContent = `Collect ${required} stamps to redeem: ${rewardName}`;
        $('stamps').innerHTML = Array.from({ length: required }, (_, i) =>
            `<div class="stamp ${i < shownStamps ? 'filled' : ''}">${i < shownStamps ? '★' : i + 1}</div>`).join('');
        $('bar').style.width = `${cyclePct}%`;
        $('cycle-pct').textContent = `${cyclePct}%`;
        $('status').textContent = `${currentStamps} of ${required} stamps available`;

        $('reward-pill').textContent = `${rewardCount} reward${rewardCount === 1 ? '' : 's'} ready`;
        $('reward-pill').className = `badge ${rewardCount > 0 ? 'badge-success' : 'badge-gold'}`;

        const banner = $('reward-banner');
        banner.classList.toggle('ready', rewardCount > 0);
        if (rewardCount > 0) {
            $('reward-banner-title').textContent = `${rewardCount} × ${rewardName} ready to redeem`;
            $('reward-banner-sub').textContent = 'Ask the cashier to redeem your reward. Your lifetime rank stays intact.';
            $('reward-banner-badge').textContent = 'Redeemable';
            $('reward-banner-badge').className = 'badge badge-success';
        } else {
            const left = Math.max(0, required - currentStamps);
            $('reward-banner-title').textContent = `${left} more stamp${left === 1 ? '' : 's'} to ${rewardName}`;
            $('reward-banner-sub').textContent = 'Show your QR code at checkout to earn a stamp.';
            $('reward-banner-badge').textContent = 'In progress';
            $('reward-banner-badge').className = 'badge badge-gold';
        }

        // Rewards Roadmap (lifetime visits)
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

        // Recent Activity / Visit Log
        $('visit-count').textContent = `${visits.length} visit${visits.length === 1 ? '' : 's'}`;
        $('history').innerHTML = visits.map((v) => `
            <li>
                <div class="list-item-text">
                    <div class="list-item-title">Visit stamp request</div>
                    <small>${esc(when(v.created_at))}${v.decided_at ? ` • Decided ${esc(when(v.decided_at))}` : ''}</small>
                </div>
                ${renderStatusBadge(v.status)}
            </li>`).join('')
            || '<li class="empty-state">No visits yet. Show your QR code on your next visit to earn your first stamp.</li>';
    }

    sb.channel('me')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles', filter: `id=eq.${me.id}` }, load)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'visit_requests', filter: `customer_id=eq.${me.id}` }, load)
        .subscribe();
    load();
})();
