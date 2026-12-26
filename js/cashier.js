(async () => {
    const me = await guard('cashier', 'owner');
    if (!me) return;

    if (me.role === 'owner') {
        $('owner-link').classList.remove('hidden');
    }

    const SESSION_KEY = `em_redemptions_${me.id}`;
    let customers = [];
    let catalog = [];
    let myVisits = [];
    let settings = { stamps_required: 5, reward_name: 'Free reward' };
    let chosen = null;
    let scanner = null;
    let loadTimer = null;
    let isLoading = false;
    let reloadQueued = false;
    let searchTimer = null;

    function scheduleLoad() {
        clearTimeout(loadTimer);
        loadTimer = setTimeout(() => {
            load().catch(() => { /* toast already shown by run() */ });
        }, 120);
    }

    function getSessionRedemptions() {
        try {
            return JSON.parse(sessionStorage.getItem(SESSION_KEY) || '[]');
        } catch {
            return [];
        }
    }

    function addSessionRedemption(customer, reward) {
        const list = getSessionRedemptions();
        list.unshift({
            kind: 'redeem',
            customer_id: customer.id,
            customer_name: customer.full_name || customer.email,
            reward_name: reward.name,
            stamps_spent: reward.cost_stamps,
            created_at: new Date().toISOString()
        });
        sessionStorage.setItem(SESSION_KEY, JSON.stringify(list.slice(0, 30)));
    }

    function tierForCustomer(c) {
        const base = Math.max(1, Number(settings.stamps_required) || 5);
        return getTierInfo(getProfileTotalVisits(c), base, settings.reward_name || 'Free reward');
    }

    function nameOfCustomer(id, fallback = 'Customer') {
        const c = customers.find((x) => x.id === id);
        return c ? (c.full_name || c.email) : fallback;
    }

    function renderCustomers() {
        const q = $('search').value.toLowerCase().trim();
        const filtered = customers.filter((c) =>
            `${c.full_name || ''} ${c.email || ''} ${c.phone || ''}`.toLowerCase().includes(q)
        );
        $('customer-count').textContent = `${filtered.length} customer${filtered.length === 1 ? '' : 's'}`;
        $('customers').innerHTML = filtered.map((c) => {
            const tier = tierForCustomer(c);
            const displayName = c.full_name || c.email;
            const isSelected = chosen && chosen.id === c.id;
            const visits = getProfileTotalVisits(c);
            return `
                <li class="${isSelected ? 'selected-row' : ''}">
                    <div class="list-item-main">
                        <div class="avatar avatar-sm ${tier.current.avatarClass}">${esc(getInitials(displayName))}</div>
                        <div class="list-item-text">
                            <div class="list-item-title">
                                <span>${esc(displayName)}</span>
                                <span class="badge ${tier.current.badgeClass}">${esc(tier.current.name)}</span>
                            </div>
                            <small>${esc(c.phone || (c.email && !c.email.endsWith('@emloyalty.local') ? c.email : '') || 'Member')} • ${c.stamps} stamps • ${visits} visits</small>
                        </div>
                    </div>
                    <button class="btn btn-sm ${isSelected ? '' : 'btn-ghost'}" data-id="${c.id}">
                        ${isSelected ? 'Selected' : 'Select'}
                    </button>
                </li>`;
        }).join('') || '<li class="empty-state">No customers match your search.</li>';
        if (window.revealStagger) revealStagger($('customers'), 'li', 'cashier-customers');
    }

    function renderSelected() {
        const hasChosen = Boolean(chosen);
        $('selected').classList.toggle('hidden', !hasChosen);
        $('selected-empty').classList.toggle('hidden', hasChosen);
        $('selected-badge').classList.toggle('hidden', !hasChosen);
        if (!hasChosen) return;

        const displayName = chosen.full_name || chosen.email || 'Customer';
        const tier = tierForCustomer(chosen);
        const currentStamps = Math.max(0, Number(chosen.stamps) || 0);
        const totalVisits = getProfileTotalVisits(chosen);
        const hasPending = myVisits.some((v) => v.customer_id === chosen.id && v.status === 'pending');

        $('selected-avatar').textContent = getInitials(displayName);
        $('selected-avatar').className = `avatar ${tier.current.avatarClass}`;
        $('selected-badge').textContent = tier.current.name;
        $('selected-badge').className = `badge ${tier.current.badgeClass}`;
        $('name').textContent = displayName;
        const displayEmail = chosen.email && !chosen.email.endsWith('@emloyalty.local') ? chosen.email : '';
        $('contact').textContent = [chosen.phone, displayEmail].filter(Boolean).join(' • ') || 'No contact info';

        $('stat-stamps').textContent = String(currentStamps);
        $('stat-visits').textContent = String(totalVisits);
        $('stat-tier').textContent = tier.current.name;
        if (window.pulseOnChange) {
            pulseOnChange($('stat-stamps'), `${chosen.id}:${currentStamps}`);
            pulseOnChange($('stat-visits'), `${chosen.id}:${totalVisits}`);
            pulseOnChange($('stat-tier'), `${chosen.id}:${tier.current.name}`);
        }

        const affordableCount = catalog.filter((r) => currentStamps >= r.cost_stamps).length;
        const notice = $('pending-status');
        if (hasPending) {
            notice.className = 'notice pending';
            $('pending-text').textContent = 'A visit request for this customer is waiting for owner approval.';
            $('pending-pill').textContent = 'Pending';
            $('pending-pill').className = 'badge badge-pending';
        } else if (affordableCount > 0) {
            notice.className = 'notice ready';
            $('pending-text').textContent = `${affordableCount} reward${affordableCount === 1 ? '' : 's'} available in the catalog.`;
            $('pending-pill').textContent = 'Ready to redeem';
            $('pending-pill').className = 'badge badge-success';
        } else {
            notice.className = 'notice';
            $('pending-text').textContent = 'No pending visit request. Ready to record a visit.';
            $('pending-pill').textContent = 'Ready';
            $('pending-pill').className = 'badge badge-gold';
        }

        $('send').disabled = hasPending;
        $('send').textContent = hasPending ? 'Request pending' : 'Send visit request';

        // Active Rewards Catalog with per-reward Redeem button
        $('catalog-ready-badge').textContent = `${affordableCount} affordable`;
        $('catalog-ready-badge').className = `badge ${affordableCount > 0 ? 'badge-success' : 'badge-gold'}`;
        $('cashier-catalog').innerHTML = catalog.map((r) => {
            const canAfford = currentStamps >= r.cost_stamps;
            const left = Math.max(0, r.cost_stamps - currentStamps);
            return `
                <li>
                    <div class="list-item-text">
                        <div class="list-item-title">
                            <span>${esc(r.name)}</span>
                            <span class="badge ${canAfford ? 'badge-gold' : ''}">${r.cost_stamps} stamps</span>
                        </div>
                        <small>${esc(r.description || (canAfford ? 'Ready to redeem' : `${left} more stamp${left === 1 ? '' : 's'} needed`))}</small>
                    </div>
                    <button class="btn btn-sm ${canAfford ? '' : 'btn-ghost'}"
                        data-redeem="${r.id}" ${canAfford ? '' : 'disabled'}>
                        ${canAfford ? 'Redeem' : `Need ${left}`}
                    </button>
                </li>`;
        }).join('') || '<li class="empty-state">No active rewards in the catalog.</li>';
        if (window.revealStagger) revealStagger($('cashier-catalog'), 'li', 'cashier-catalog');
    }

    function renderShiftLog() {
        const visitsMapped = myVisits.map((v) => ({
            kind: 'visit',
            status: v.status,
            customer_name: nameOfCustomer(v.customer_id),
            label: 'Visit request sent',
            created_at: v.created_at
        }));
        const redemptionsMapped = getSessionRedemptions().map((r) => ({
            kind: 'redeem',
            status: 'redeemed',
            customer_name: r.customer_name || nameOfCustomer(r.customer_id),
            label: r.reward_name
                ? `Redeemed: ${r.reward_name} (−${r.stamps_spent} stamps)`
                : 'Reward redeemed',
            created_at: r.created_at
        }));

        const combined = [...visitsMapped, ...redemptionsMapped]
            .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
            .slice(0, 30);

        $('shift-count').textContent = `${combined.length} action${combined.length === 1 ? '' : 's'}`;
        $('shift-log').innerHTML = combined.map((item) => {
            const badge = item.kind === 'redeem'
                ? '<span class="badge badge-success">Redeemed</span>'
                : renderStatusBadge(item.status);
            return `
                <li>
                    <div class="list-item-text">
                        <div class="list-item-title">${esc(item.customer_name)}</div>
                        <small>${esc(item.label)} • ${esc(when(item.created_at))}</small>
                    </div>
                    ${badge}
                </li>`;
        }).join('') || '<li class="empty-state">No actions yet this shift. Send a visit request or redeem a reward to see it here.</li>';
        if (window.revealStagger) revealStagger($('shift-log'), 'li', 'cashier-shift-log');
    }

    async function load() {
        if (isLoading) {
            reloadQueued = true;
            return;
        }
        isLoading = true;
        try {
            const [custRows, settingsRow, catalogRows, visitRows] = await Promise.all([
                run(sb.from('profiles')
                    .select('id, email, full_name, phone, role, stamps, total_visits, rewards')
                    .eq('role', 'customer')
                    .order('full_name')),
                run(sb.from('settings').select('*').eq('id', 1).maybeSingle()),
                run(sb.from('rewards_catalog')
                    .select('id, name, description, cost_stamps, is_active, sort_order')
                    .eq('is_active', true)
                    .order('sort_order', { ascending: true })
                    .order('cost_stamps', { ascending: true })),
                run(sb.from('visit_requests').select('*').eq('cashier_id', me.id)
                    .order('created_at', { ascending: false }).limit(30)),
            ]);
            customers = custRows || [];
            if (settingsRow) settings = settingsRow;
            catalog = catalogRows || [];
            myVisits = visitRows || [];
            if (chosen) {
                chosen = customers.find((c) => c.id === chosen.id) || null;
            }
            renderCustomers();
            renderSelected();
            renderShiftLog();
        } finally {
            isLoading = false;
            if (reloadQueued) {
                reloadQueued = false;
                scheduleLoad();
            }
        }
    }

    async function select(id, forceRefresh = false) {
        const cleanId = String(id || '').trim();
        if (!cleanId) return;
        let found = customers.find((c) => c.id === cleanId) || null;
        if (!found || forceRefresh) {
            await load().catch(() => {});
            found = customers.find((c) => c.id === cleanId) || null;
        }
        chosen = found;
        if (!chosen) return toast('Customer not found');
        renderCustomers();
        renderSelected();
        if (window.innerWidth <= 900) {
            $('selected-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    }

    async function stopScan() {
        const active = scanner;
        scanner = null;
        if (active) {
            try { await active.stop(); } catch { /* ignore */ }
        }
        $('scan').textContent = 'Start camera';
        $('scanner-box').classList.remove('active');
        $('scanner-placeholder').classList.remove('hidden');
    }

    $('scan').onclick = async () => {
        if (scanner) return stopScan();
        $('scan').disabled = true;
        try {
            $('scanner-placeholder').classList.add('hidden');
            $('scanner-box').classList.add('active');
            const reader = new Html5Qrcode('reader');
            await reader.start({ facingMode: 'environment' }, { fps: 10, qrbox: 220 }, async (text) => {
                if (!scanner) return;
                await stopScan();
                select(text.trim(), true);
            });
            scanner = reader;
            $('scan').textContent = 'Stop camera';
        } catch (e) {
            $('scanner-box').classList.remove('active');
            $('scanner-placeholder').classList.remove('hidden');
            toast('Camera unavailable. Allow access and use HTTPS or localhost.');
        } finally {
            $('scan').disabled = false;
        }
    };

    $('search').oninput = () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(renderCustomers, 80);
    };
    $('customers').onclick = (e) => {
        const btn = e.target.closest('button[data-id]');
        if (btn) select(btn.dataset.id);
    };

    $('send').onclick = async () => {
        if (!chosen) return;
        $('send').disabled = true;
        try {
            await run(sb.rpc('create_visit_request', { p_customer: chosen.id }));
            toast('Visit request sent for approval');
            await load();
        } catch {
            renderSelected();
        }
    };

    $('cashier-catalog').onclick = async (e) => {
        const btn = e.target.closest('button[data-redeem]');
        if (!btn || !chosen) return;
        const reward = catalog.find((r) => String(r.id) === btn.dataset.redeem);
        if (!reward) return;

        const ok = await askConfirm({
            title: 'Redeem reward',
            message: `Redeem "${reward.name}" for ${reward.cost_stamps} stamps from ${chosen.full_name || chosen.email}? Lifetime visits and rank stay unchanged.`,
            confirmText: 'Redeem reward'
        });
        if (!ok) return;

        btn.disabled = true;
        try {
            await run(sb.rpc('redeem_reward', {
                p_customer: chosen.id,
                p_reward_id: Number(reward.id)
            }));
            addSessionRedemption(chosen, reward);
            toast(`Redeemed ${reward.name}`);
            await load();
        } catch {
            renderSelected();
        }
    };

    const channel = sb.channel('cashier')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'visit_requests' }, scheduleLoad)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, scheduleLoad)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'rewards_catalog' }, scheduleLoad)
        .subscribe();

    window.addEventListener('pagehide', () => {
        stopScan();
        sb.removeChannel(channel);
    }, { once: true });

    load().catch(() => { /* toast already shown by run() */ }).finally(() => {
        if (window.markPageReady) markPageReady();
    });
})();
