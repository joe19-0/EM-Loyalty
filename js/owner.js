(async () => {
    if (!await guard('owner')) return;

    let users = [];
    let auditLog = [];
    let auditFilter = 'all';

    const rawNameOf = (id) => {
        const u = users.find((x) => x.id === id);
        return u ? (u.full_name || u.email) : 'Unknown';
    };
    const nameOf = (id) => esc(rawNameOf(id));

    function actionLabel(action) {
        switch (action) {
            case 'visit_requested': return 'Visit requested';
            case 'visit_approved': return 'Visit approved';
            case 'visit_rejected': return 'Visit rejected';
            case 'reward_redeemed': return 'Reward redeemed';
            case 'role_changed': return 'Role changed';
            default: return String(action || '').replace(/_/g, ' ');
        }
    }

    function actionBadge(action) {
        if (action === 'visit_approved' || action === 'reward_redeemed') {
            return `<span class="badge badge-approved">${esc(actionLabel(action))}</span>`;
        }
        if (action === 'visit_rejected') {
            return `<span class="badge badge-rejected">${esc(actionLabel(action))}</span>`;
        }
        if (action === 'visit_requested') {
            return `<span class="badge badge-pending">${esc(actionLabel(action))}</span>`;
        }
        return `<span class="badge badge-gold">${esc(actionLabel(action))}</span>`;
    }

    function renderUsers() {
        const q = $('search').value.toLowerCase().trim();
        const filtered = users
            .filter((u) => u.role !== 'owner')
            .filter((u) => `${u.full_name || ''} ${u.email || ''} ${u.role || ''}`.toLowerCase().includes(q));

        $('staff-count').textContent = `${filtered.length} user${filtered.length === 1 ? '' : 's'}`;
        $('users').innerHTML = filtered.map((u) => {
            const isCashier = u.role === 'cashier';
            const displayName = rawNameOf(u.id);
            return `
                <li>
                    <div class="list-item-main">
                        <div class="avatar avatar-sm ${isCashier ? 'tier-gold' : 'tier-silver'}">${esc(getInitials(displayName))}</div>
                        <div class="list-item-text">
                            <div class="list-item-title">
                                <span>${esc(displayName)}</span>
                                <span class="badge ${isCashier ? 'badge-gold' : ''}">${esc(u.role)}</span>
                            </div>
                            <small>${esc(u.email || '')}${u.role === 'customer' ? ` • ${u.stamps} stamps` : ''}</small>
                        </div>
                    </div>
                    <button class="btn btn-sm ${isCashier ? 'btn-danger' : 'btn-ghost'}"
                        data-id="${u.id}" data-role="${isCashier ? 'customer' : 'cashier'}">
                        ${isCashier ? 'Remove cashier' : 'Make cashier'}
                    </button>
                </li>`;
        }).join('') || '<li class="empty-state">No users found.</li>';
    }

    function renderAudit() {
        const q = $('audit-search').value.toLowerCase().trim();
        const filtered = auditLog.filter((a) => {
            if (auditFilter !== 'all' && a.action !== auditFilter) return false;
            if (!q) return true;
            const hay = `${actionLabel(a.action)} ${rawNameOf(a.target_id)} ${rawNameOf(a.actor_id)}`.toLowerCase();
            return hay.includes(q);
        });

        $('audit-count').textContent = `${filtered.length} event${filtered.length === 1 ? '' : 's'}`;
        $('audit').innerHTML = filtered.map((a) => {
            const detail = a.details && a.details.new_role ? ` → ${a.details.new_role}` : '';
            return `
                <li>
                    <div class="list-item-text">
                        <div class="list-item-title">
                            <span>${nameOf(a.target_id)}${esc(detail)}</span>
                        </div>
                        <small>By ${nameOf(a.actor_id)} • ${esc(when(a.created_at))}</small>
                    </div>
                    ${actionBadge(a.action)}
                </li>`;
        }).join('') || '<li class="empty-state">No matching audit events.</li>';
    }

    function renderMilestones(settings) {
        const req = Math.max(1, Number(settings?.stamps_required) || 10);
        const rewardName = settings?.reward_name || 'Free reward';
        $('settings-summary').textContent = `Active reward: “${rewardName}” — customers earn 1 reward every ${req} approved stamps (managed in database settings).`;
        $('settings-badge').textContent = `${req} stamps / reward`;

        const milestones = getMilestones(req, rewardName);
        $('milestones').innerHTML = milestones.map((m) => `
            <article class="milestone">
                <div class="milestone-head">
                    <span class="badge ${m.badgeClass}">${esc(m.name)}</span>
                    <span class="milestone-stamps">${m.min}+ stamps</span>
                </div>
                <div class="milestone-title">${esc(m.name)}</div>
                <p class="milestone-reward">${esc(m.reward)}</p>
                <div class="milestone-status">Milestone tier</div>
            </article>`).join('');
    }

    async function load() {
        const [people, pending, settings, allVisits, log] = await Promise.all([
            run(sb.from('profiles').select('*').order('full_name')),
            run(sb.from('visit_requests').select('*').eq('status', 'pending').order('created_at')),
            run(sb.from('settings').select('*').eq('id', 1).maybeSingle()),
            run(sb.from('visit_requests').select('status')),
            run(sb.from('audit_log').select('*').order('id', { ascending: false }).limit(200)),
        ]);

        users = people || [];
        auditLog = log || [];

        const approvedCount = (allVisits || []).filter((v) => v.status === 'approved').length;
        const redeemedCount = auditLog.filter((a) => a.action === 'reward_redeemed').length;
        const cashierCount = users.filter((u) => u.role === 'cashier').length;
        const customerCount = users.filter((u) => u.role === 'customer').length;

        // KPI Strip
        $('kpi-pending').textContent = String((pending || []).length);
        $('kpi-stamps').textContent = String(approvedCount);
        $('kpi-redeemed').textContent = String(redeemedCount);
        $('kpi-cashiers').textContent = String(cashierCount);
        $('kpi-customers-hint').textContent = `${customerCount} customer${customerCount === 1 ? '' : 's'} enrolled`;

        // Pending Approvals Queue
        $('pending-count').textContent = `${(pending || []).length} pending`;
        $('pending-count').className = `badge ${(pending || []).length > 0 ? 'badge-pending' : 'badge-success'}`;
        $('pending').innerHTML = (pending || []).map((v) => {
            const custName = rawNameOf(v.customer_id);
            return `
                <li>
                    <div class="list-item-main">
                        <div class="avatar avatar-sm tier-gold">${esc(getInitials(custName))}</div>
                        <div class="list-item-text">
                            <div class="list-item-title">${esc(custName)}</div>
                            <small>By ${nameOf(v.cashier_id)} • ${esc(when(v.created_at))}</small>
                        </div>
                    </div>
                    <span class="actions">
                        <button class="btn btn-sm" data-id="${v.id}" data-ok="1">Approve</button>
                        <button class="btn btn-sm btn-danger" data-id="${v.id}" data-ok="0">Reject</button>
                    </span>
                </li>`;
        }).join('') || '<li class="empty-state">All caught up — no pending visit requests.</li>';

        renderUsers();
        renderMilestones(settings);
        renderAudit();
    }

    $('pending').onclick = async (e) => {
        const b = e.target.closest('button[data-id]');
        if (!b) return;
        b.disabled = true;
        try {
            const approve = b.dataset.ok === '1';
            await run(sb.rpc('decide_visit_request', { p_request: Number(b.dataset.id), p_approve: approve }));
            toast(approve ? 'Visit approved — stamp added' : 'Visit rejected');
        } finally {
            load();
        }
    };

    $('users').onclick = async (e) => {
        const b = e.target.closest('button[data-id]');
        if (!b) return;
        const targetRole = b.dataset.role;
        const promoting = targetRole === 'cashier';
        const ok = await askConfirm({
            title: promoting ? 'Promote to cashier' : 'Remove cashier role',
            message: promoting
                ? `Grant cashier access to ${rawNameOf(b.dataset.id)}?`
                : `Revert ${rawNameOf(b.dataset.id)} back to a customer account?`,
            confirmText: promoting ? 'Make cashier' : 'Remove cashier',
            danger: !promoting
        });
        if (!ok) return;
        b.disabled = true;
        try {
            await run(sb.rpc('set_user_role', { p_user: b.dataset.id, p_role: targetRole }));
            toast(promoting ? 'Promoted to cashier' : 'Cashier access removed');
        } finally {
            load();
        }
    };

    $('audit-filters').onclick = (e) => {
        const chip = e.target.closest('button[data-filter]');
        if (!chip) return;
        auditFilter = chip.dataset.filter;
        $('audit-filters').querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c === chip));
        renderAudit();
    };

    $('search').oninput = renderUsers;
    $('audit-search').oninput = renderAudit;

    sb.channel('owner')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'visit_requests' }, load)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, load)
        .subscribe();

    load();
})();
