(async () => {
    const me = await guard('cashier', 'owner');
    if (!me) return;

    if (me.role === 'owner') {
        $('owner-link').classList.remove('hidden');
    }

    const SESSION_KEY = `em_redemptions_${me.id}`;
    let customers = [];
    let myVisits = [];
    let settings = { stamps_required: 10, reward_name: 'Free reward' };
    let chosen = null;
    let scanner = null;

    function getSessionRedemptions() {
        try {
            return JSON.parse(sessionStorage.getItem(SESSION_KEY) || '[]');
        } catch {
            return [];
        }
    }

    function addSessionRedemption(customer) {
        const list = getSessionRedemptions();
        list.unshift({
            kind: 'redeem',
            customer_id: customer.id,
            customer_name: customer.full_name || customer.email,
            created_at: new Date().toISOString()
        });
        sessionStorage.setItem(SESSION_KEY, JSON.stringify(list.slice(0, 30)));
    }

    function tierForCustomer(c) {
        const req = Math.max(1, Number(settings.stamps_required) || 10);
        return getTierInfo(getProfileTotalVisits(c), req, settings.reward_name || 'Free reward');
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
            const readyRewards = Math.max(0, Number(c.rewards) || 0);
            return `
                <li class="${isSelected ? 'selected-row' : ''}">
                    <div class="list-item-main">
                        <div class="avatar avatar-sm ${tier.current.avatarClass}">${esc(getInitials(displayName))}</div>
                        <div class="list-item-text">
                            <div class="list-item-title">
                                <span>${esc(displayName)}</span>
                                <span class="badge ${tier.current.badgeClass}">${esc(tier.current.name)}</span>
                            </div>
                            <small>${esc(c.phone || c.email || '')} • ${c.stamps} stamps${readyRewards ? ` • ${readyRewards} reward${readyRewards === 1 ? '' : 's'}` : ''}</small>
                        </div>
                    </div>
                    <button class="btn btn-sm ${isSelected ? '' : 'btn-ghost'}" data-id="${c.id}">
                        ${isSelected ? 'Selected' : 'Select'}
                    </button>
                </li>`;
        }).join('') || '<li class="empty-state">No customers match your search.</li>';
    }

    function renderSelected() {
        const hasChosen = Boolean(chosen);
        $('selected').classList.toggle('hidden', !hasChosen);
        $('selected-empty').classList.toggle('hidden', hasChosen);
        $('selected-badge').classList.toggle('hidden', !hasChosen);
        if (!hasChosen) return;

        const req = Math.max(1, Number(settings.stamps_required) || 10);
        const rewardName = settings.reward_name || 'Free reward';
        const displayName = chosen.full_name || chosen.email || 'Customer';
        const tier = tierForCustomer(chosen);
        const pct = Math.min(100, Math.round(((Number(chosen.stamps) || 0) / req) * 100));
        const hasPending = myVisits.some((v) => v.customer_id === chosen.id && v.status === 'pending');

        $('selected-avatar').textContent = getInitials(displayName);
        $('selected-avatar').className = `avatar ${tier.current.avatarClass}`;
        $('selected-badge').textContent = tier.current.name;
        $('selected-badge').className = `badge ${tier.current.badgeClass}`;
        $('name').textContent = displayName;
        $('contact').textContent = [chosen.phone, chosen.email].filter(Boolean).join(' • ') || 'No contact info';

        const rewardCount = Math.max(0, Number(chosen.rewards) || 0);
        $('stat-stamps').textContent = `${chosen.stamps}/${req}`;
        $('stat-rewards').textContent = String(rewardCount);
        $('stat-tier').textContent = tier.current.name;

        $('info').textContent = `${chosen.stamps} of ${req} stamps toward ${rewardName}`;
        $('cycle-pct').textContent = `${pct}%`;
        $('selected-bar').style.width = `${pct}%`;

        const notice = $('pending-status');
        if (hasPending) {
            notice.className = 'notice pending';
            $('pending-text').textContent = 'A visit request for this customer is waiting for owner approval.';
            $('pending-pill').textContent = 'Pending';
            $('pending-pill').className = 'badge badge-pending';
        } else if (rewardCount > 0) {
            notice.className = 'notice ready';
            $('pending-text').textContent = `${rewardCount} × ${rewardName} available to redeem right now.`;
            $('pending-pill').textContent = 'Reward ready';
            $('pending-pill').className = 'badge badge-success';
        } else {
            notice.className = 'notice';
            $('pending-text').textContent = 'No pending visit request. Ready to record a visit.';
            $('pending-pill').textContent = 'Ready';
            $('pending-pill').className = 'badge badge-gold';
        }

        $('send').disabled = hasPending;
        $('send').textContent = hasPending ? 'Request pending' : 'Send visit request';
        $('redeem').disabled = rewardCount <= 0;
    }

    function renderShiftLog() {
        const visitsMapped = myVisits.map((v) => ({
            kind: 'visit',
            status: v.status,
            customer_name: nameOfCustomer(v.customer_id),
            created_at: v.created_at
        }));
        const redemptionsMapped = getSessionRedemptions().map((r) => ({
            kind: 'redeem',
            status: 'redeemed',
            customer_name: r.customer_name || nameOfCustomer(r.customer_id),
            created_at: r.created_at
        }));

        const combined = [...visitsMapped, ...redemptionsMapped]
            .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
            .slice(0, 30);

        $('shift-count').textContent = `${combined.length} action${combined.length === 1 ? '' : 's'}`;
        $('shift-log').innerHTML = combined.map((item) => {
            const label = item.kind === 'redeem' ? 'Reward redeemed' : 'Visit request sent';
            const badge = item.kind === 'redeem'
                ? '<span class="badge badge-success">Redeemed</span>'
                : renderStatusBadge(item.status);
            return `
                <li>
                    <div class="list-item-text">
                        <div class="list-item-title">${esc(item.customer_name)}</div>
                        <small>${esc(label)} • ${esc(when(item.created_at))}</small>
                    </div>
                    ${badge}
                </li>`;
        }).join('') || '<li class="empty-state">No actions yet this shift. Send a visit request or redeem a reward to see it here.</li>';
    }

    async function load() {
        const [custRows, settingsRow, visitRows] = await Promise.all([
            run(sb.from('profiles').select('*').eq('role', 'customer').order('full_name')),
            run(sb.from('settings').select('*').eq('id', 1).maybeSingle()),
            run(sb.from('visit_requests').select('*').eq('cashier_id', me.id)
                .order('created_at', { ascending: false }).limit(30)),
        ]);
        customers = custRows || [];
        if (settingsRow) settings = settingsRow;
        myVisits = visitRows || [];
        if (chosen) {
            chosen = customers.find((c) => c.id === chosen.id) || null;
        }
        renderCustomers();
        renderSelected();
        renderShiftLog();
    }

    async function select(id) {
        await load();
        chosen = customers.find((c) => c.id === id) || null;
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
                select(text.trim());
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

    $('search').oninput = renderCustomers;
    $('customers').onclick = (e) => {
        const btn = e.target.closest('button[data-id]');
        if (btn) select(btn.dataset.id);
    };

    $('send').onclick = async () => {
        if (!chosen) return;
        $('send').disabled = true;
        try {
            await run(sb.rpc('create_visit_request', { p_customer: chosen.id }));
            toast('Request sent for approval');
            await load();
        } catch {
            renderSelected();
        }
    };

    $('redeem').onclick = async () => {
        if (!chosen) return;
        const ok = await askConfirm({
            title: 'Redeem reward',
            message: `Redeem one earned reward for ${chosen.full_name || chosen.email}? Lifetime visits and rank stay unchanged.`,
            confirmText: 'Redeem reward'
        });
        if (!ok) return;
        $('redeem').disabled = true;
        try {
            await run(sb.rpc('redeem_reward', { p_customer: chosen.id }));
            addSessionRedemption(chosen);
            toast('Reward redeemed');
            await load();
        } catch {
            renderSelected();
        }
    };

    sb.channel('cashier')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'visit_requests' }, load)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, load)
        .subscribe();

    load();
})();
