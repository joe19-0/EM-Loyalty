(async () => {
    if (!await guard('owner')) return;

    let users = [];
    let catalog = [];
    let auditLog = [];
    let auditFilter = 'all';
    let loadTimer = null;
    let isLoading = false;
    let reloadQueued = false;
    let searchTimer = null;
    let auditSearchTimer = null;

    function scheduleLoad() {
        clearTimeout(loadTimer);
        loadTimer = setTimeout(() => {
            load().catch(() => { /* toast already shown by run() */ });
        }, 120);
    }

    const rawNameOf = (id) => {
        if (!id) return 'Catalog';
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
            case 'reward_created': return 'Reward added';
            case 'reward_updated': return 'Reward updated';
            case 'reward_deleted': return 'Reward deleted';
            case 'role_changed': return 'Role changed';
            default: return String(action || '').replace(/_/g, ' ');
        }
    }

    function actionBadge(action) {
        if (action === 'visit_approved' || action === 'reward_redeemed' || action === 'reward_created') {
            return `<span class="badge badge-approved">${esc(actionLabel(action))}</span>`;
        }
        if (action === 'visit_rejected' || action === 'reward_deleted') {
            return `<span class="badge badge-rejected">${esc(actionLabel(action))}</span>`;
        }
        if (action === 'visit_requested') {
            return `<span class="badge badge-pending">${esc(actionLabel(action))}</span>`;
        }
        return `<span class="badge badge-gold">${esc(actionLabel(action))}</span>`;
    }

    function resetRewardForm() {
        $('reward-id').value = '';
        $('reward-name').value = '';
        $('reward-desc').value = '';
        $('reward-cost').value = '5';
        $('reward-order').value = String(catalog.length + 1);
        $('reward-active').checked = true;
        $('reward-save').textContent = 'Add reward';
        $('reward-cancel').classList.add('hidden');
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
            const visits = getProfileTotalVisits(u);
            return `
                <li>
                    <div class="list-item-main">
                        <div class="avatar avatar-sm ${isCashier ? 'tier-gold' : 'tier-silver'}">${esc(getInitials(displayName))}</div>
                        <div class="list-item-text">
                            <div class="list-item-title">
                                <span>${esc(displayName)}</span>
                                <span class="badge ${isCashier ? 'badge-gold' : ''}">${esc(u.role)}</span>
                            </div>
                            <small>${esc(u.phone || (u.email && !u.email.endsWith('@emloyalty.local') ? u.email : '') || u.role)}${u.role === 'customer' ? ` • ${u.stamps} stamps • ${visits} visits` : ''}</small>
                        </div>
                    </div>
                    <button class="btn btn-sm ${isCashier ? 'btn-danger' : 'btn-ghost'}"
                        data-id="${u.id}" data-role="${isCashier ? 'customer' : 'cashier'}">
                        ${isCashier ? 'Remove cashier' : 'Make cashier'}
                    </button>
                </li>`;
        }).join('') || '<li class="empty-state">No users found.</li>';
        if (window.revealStagger) revealStagger($('users'), 'li', 'owner-users');
    }

    function renderCatalog() {
        const activeCount = catalog.filter((r) => r.is_active).length;
        $('catalog-count').textContent = `${activeCount} active / ${catalog.length} total`;
        $('owner-catalog').innerHTML = catalog.map((r) => `
            <article class="catalog-card ${r.is_active ? '' : 'inactive'}">
                <div class="catalog-head">
                    <div class="catalog-title">${esc(r.name)}</div>
                    <span class="badge ${r.is_active ? 'badge-success' : ''}">
                        ${r.is_active ? 'Active' : 'Hidden'}
                    </span>
                </div>
                ${r.description ? `<p class="catalog-desc">${esc(r.description)}</p>` : ''}
                <div class="catalog-meta">
                    <span class="catalog-cost">${r.cost_stamps} stamp${r.cost_stamps === 1 ? '' : 's'}</span>
                    <span>Order #${r.sort_order}</span>
                </div>
                <div class="actions" style="margin-top:.3rem">
                    <button type="button" class="btn btn-sm btn-ghost" data-edit="${r.id}">Edit</button>
                    <button type="button" class="btn btn-sm btn-ghost" data-toggle="${r.id}">
                        ${r.is_active ? 'Hide' : 'Show'}
                    </button>
                    <button type="button" class="btn btn-sm btn-danger" data-del="${r.id}">Delete</button>
                </div>
            </article>`).join('') || '<div class="empty-state">No rewards yet. Add your first reward above.</div>';
        if (window.revealStagger) revealStagger($('owner-catalog'), '.catalog-card', 'owner-catalog');
    }

    function renderAudit() {
        const q = $('audit-search').value.toLowerCase().trim();
        const filtered = auditLog.filter((a) => {
            if (auditFilter !== 'all' && a.action !== auditFilter) return false;
            if (!q) return true;
            const d = a.details || {};
            const hay = `${actionLabel(a.action)} ${rawNameOf(a.target_id)} ${rawNameOf(a.actor_id)} ${d.reward_name || ''}`.toLowerCase();
            return hay.includes(q);
        });

        $('audit-count').textContent = `${filtered.length} event${filtered.length === 1 ? '' : 's'}`;
        $('audit').innerHTML = filtered.map((a) => {
            const d = a.details || {};
            let titleText = nameOf(a.target_id);
            if (a.action === 'reward_redeemed' && d.reward_name) {
                titleText = `${nameOf(a.target_id)} — ${esc(d.reward_name)} (−${Number(d.stamps_spent) || 0} stamps)`;
            } else if ((a.action === 'reward_created' || a.action === 'reward_updated' || a.action === 'reward_deleted') && d.reward_name) {
                titleText = `${esc(d.reward_name)}${d.cost_stamps ? ` (${d.cost_stamps} stamps)` : ''}`;
            } else if (d.new_role) {
                titleText = `${nameOf(a.target_id)} → ${esc(d.new_role)}`;
            }
            return `
                <li>
                    <div class="list-item-text">
                        <div class="list-item-title"><span>${titleText}</span></div>
                        <small>By ${nameOf(a.actor_id)} • ${esc(when(a.created_at))}</small>
                    </div>
                    ${actionBadge(a.action)}
                </li>`;
        }).join('') || '<li class="empty-state">No matching audit events.</li>';
        if (window.revealStagger) revealStagger($('audit'), 'li', 'owner-audit');
    }

    function renderMilestones(settings) {
        const req = Math.max(1, Number(settings?.stamps_required) || 5);
        const rewardName = settings?.reward_name || 'Free reward';
        $('settings-summary').textContent = 'Customer tiers advance strictly with lifetime approved visits and never drop when redeeming rewards.';
        const milestones = getMilestones(req, rewardName);
        $('milestones').innerHTML = milestones.map((m) => `
            <article class="milestone">
                <div class="milestone-head">
                    <span class="badge ${m.badgeClass}">${esc(m.name)}</span>
                    <span class="milestone-stamps">${m.min}+ visits</span>
                </div>
                <div class="milestone-title">${esc(m.name)}</div>
                <p class="milestone-reward">${esc(m.reward)}</p>
                <div class="milestone-status">Lifetime tier</div>
            </article>`).join('');
        if (window.revealStagger) revealStagger($('milestones'), '.milestone', 'owner-milestones');
    }

    async function load() {
        if (isLoading) {
            reloadQueued = true;
            return;
        }
        isLoading = true;
        try {
            const [people, settings, catalogRows, allVisits, log] = await Promise.all([
                run(sb.from('profiles')
                    .select('id, email, full_name, phone, role, stamps, total_visits, rewards')
                    .order('full_name')),
                run(sb.from('settings').select('*').eq('id', 1).maybeSingle()),
                run(sb.from('rewards_catalog')
                    .select('id, name, description, cost_stamps, is_active, sort_order')
                    .order('sort_order', { ascending: true })
                    .order('cost_stamps', { ascending: true })),
                run(sb.from('visit_requests').select('*').order('created_at', { ascending: true })),
                run(sb.from('audit_log').select('*').order('id', { ascending: false }).limit(200)),
            ]);

            users = people || [];
            catalog = catalogRows || [];
            auditLog = log || [];
            const visits = allVisits || [];
            const pending = visits.filter((v) => v.status === 'pending');

            const approvedCount = visits.filter((v) => v.status === 'approved').length;
            const redeemedCount = auditLog.filter((a) => a.action === 'reward_redeemed').length;
            const cashierCount = users.filter((u) => u.role === 'cashier').length;
            const customerCount = users.filter((u) => u.role === 'customer').length;

            // KPI Strip
            $('kpi-pending').textContent = String(pending.length);
            $('kpi-stamps').textContent = String(approvedCount);
            $('kpi-redeemed').textContent = String(redeemedCount);
            $('kpi-cashiers').textContent = String(cashierCount);
            $('kpi-customers-hint').textContent = `${customerCount} customer${customerCount === 1 ? '' : 's'} enrolled`;
            if (window.pulseOnChange) {
                pulseOnChange($('kpi-pending'), pending.length);
                pulseOnChange($('kpi-stamps'), approvedCount);
                pulseOnChange($('kpi-redeemed'), redeemedCount);
                pulseOnChange($('kpi-cashiers'), cashierCount);
            }

            // Pending Approvals Queue
            $('pending-count').textContent = `${pending.length} pending`;
            $('pending-count').className = `badge ${pending.length > 0 ? 'badge-pending' : 'badge-success'}`;
            $('pending').innerHTML = pending.map((v) => {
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
            if (window.revealStagger) revealStagger($('pending'), 'li', 'owner-pending');

            renderUsers();
            renderCatalog();
            renderMilestones(settings);
            renderAudit();
            if (!$('reward-id').value && !$('reward-name').value) {
                $('reward-order').value = String(catalog.length + 1);
            }
        } finally {
            isLoading = false;
            if (reloadQueued) {
                reloadQueued = false;
                scheduleLoad();
            }
        }
    }

    $('pending').onclick = async (e) => {
        const b = e.target.closest('button[data-id]');
        if (!b) return;
        b.disabled = true;
        try {
            const approve = b.dataset.ok === '1';
            await run(sb.rpc('decide_visit_request', { p_request: Number(b.dataset.id), p_approve: approve }));
            toast(approve ? 'Visit approved — +1 stamp & visit added' : 'Visit rejected');
        } catch {
            /* toast already shown by run() */
        } finally {
            scheduleLoad();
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
        } catch {
            /* toast already shown by run() */
        } finally {
            scheduleLoad();
        }
    };

    $('reward-form').onsubmit = async (e) => {
        e.preventDefault();
        const saveBtn = $('reward-save');
        saveBtn.disabled = true;
        const idVal = $('reward-id').value.trim();
        try {
            await run(sb.rpc('upsert_reward', {
                p_id: idVal ? Number(idVal) : null,
                p_name: $('reward-name').value.trim(),
                p_description: $('reward-desc').value.trim(),
                p_cost_stamps: Number($('reward-cost').value),
                p_is_active: $('reward-active').checked,
                p_sort_order: Number($('reward-order').value) || 0
            }));
            toast(idVal ? 'Reward updated' : 'Reward added');
            resetRewardForm();
            scheduleLoad();
        } catch {
            /* toast already shown by run() */
        } finally {
            saveBtn.disabled = false;
        }
    };

    $('reward-cancel').onclick = resetRewardForm;

    $('owner-catalog').onclick = async (e) => {
        const editBtn = e.target.closest('button[data-edit]');
        if (editBtn) {
            const r = catalog.find((x) => String(x.id) === editBtn.dataset.edit);
            if (!r) return;
            $('reward-id').value = String(r.id);
            $('reward-name').value = r.name;
            $('reward-desc').value = r.description || '';
            $('reward-cost').value = String(r.cost_stamps);
            $('reward-order').value = String(r.sort_order);
            $('reward-active').checked = Boolean(r.is_active);
            $('reward-save').textContent = 'Save changes';
            $('reward-cancel').classList.remove('hidden');
            $('reward-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
        }

        const toggleBtn = e.target.closest('button[data-toggle]');
        if (toggleBtn) {
            const r = catalog.find((x) => String(x.id) === toggleBtn.dataset.toggle);
            if (!r) return;
            toggleBtn.disabled = true;
            try {
                await run(sb.rpc('upsert_reward', {
                    p_id: Number(r.id),
                    p_name: r.name,
                    p_description: r.description || '',
                    p_cost_stamps: Number(r.cost_stamps),
                    p_is_active: !r.is_active,
                    p_sort_order: Number(r.sort_order) || 0
                }));
                toast(r.is_active ? 'Reward hidden' : 'Reward activated');
            } catch {
                /* toast already shown by run() */
            } finally {
                scheduleLoad();
            }
            return;
        }

        const delBtn = e.target.closest('button[data-del]');
        if (delBtn) {
            const r = catalog.find((x) => String(x.id) === delBtn.dataset.del);
            if (!r) return;
            const ok = await askConfirm({
                title: 'Delete reward',
                message: `Permanently delete "${r.name}" from the rewards catalog?`,
                confirmText: 'Delete',
                danger: true
            });
            if (!ok) return;
            delBtn.disabled = true;
            try {
                await run(sb.rpc('delete_reward', { p_id: Number(r.id) }));
                toast('Reward deleted');
                if ($('reward-id').value === String(r.id)) resetRewardForm();
            } catch {
                /* toast already shown by run() */
            } finally {
                scheduleLoad();
            }
        }
    };

    $('audit-filters').onclick = (e) => {
        const chip = e.target.closest('button[data-filter]');
        if (!chip) return;
        auditFilter = chip.dataset.filter;
        $('audit-filters').querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c === chip));
        renderAudit();
    };

    $('search').oninput = () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(renderUsers, 80);
    };
    $('audit-search').oninput = () => {
        clearTimeout(auditSearchTimer);
        auditSearchTimer = setTimeout(renderAudit, 80);
    };

    const channel = sb.channel('owner')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'visit_requests' }, scheduleLoad)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, scheduleLoad)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'rewards_catalog' }, scheduleLoad)
        .subscribe();

    window.addEventListener('pagehide', () => sb.removeChannel(channel), { once: true });

    load().catch(() => { /* toast already shown by run() */ }).finally(() => {
        if (window.markPageReady) markPageReady();
    });
})();
