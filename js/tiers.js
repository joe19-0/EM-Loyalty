// Shared loyalty tier, roadmap, and avatar helpers (pure JS, no backend changes)

function getInitials(name, fallback = 'EM') {
    const clean = String(name || '').trim();
    if (!clean) return fallback;
    const parts = clean.split(/[\s@._-]+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return clean.slice(0, 2).toUpperCase();
}

function getMilestones(stampsRequired = 10, rewardName = 'Free reward') {
    const req = Math.max(1, Number(stampsRequired) || 10);
    const silverMin = Math.max(1, Math.round(req * 0.5));
    const goldMin = req;
    const vipMin = req * 2;
    return [
        {
            key: 'bronze',
            name: 'Bronze',
            badgeClass: 'badge-bronze',
            avatarClass: 'tier-bronze',
            min: 0,
            reward: 'Welcome tier — start collecting stamps on every visit'
        },
        {
            key: 'silver',
            name: 'Silver',
            badgeClass: 'badge-silver',
            avatarClass: 'tier-silver',
            min: silverMin,
            reward: `Unlocked at ${silverMin} lifetime visits — priority perks & mini touch-ups`
        },
        {
            key: 'gold',
            name: 'Gold',
            badgeClass: 'badge-gold',
            avatarClass: 'tier-gold',
            min: goldMin,
            reward: `Unlocked at ${goldMin} lifetime visits — exclusive member rewards`
        },
        {
            key: 'vip',
            name: 'VIP',
            badgeClass: 'badge-vip',
            avatarClass: 'tier-vip',
            min: vipMin,
            reward: `Unlocked at ${vipMin} lifetime visits — priority booking & VIP gifts`
        }
    ];
}

function getTierInfo(score, stampsRequired = 10, rewardName = 'Free reward') {
    const total = Math.max(0, Number(score) || 0);
    const milestones = getMilestones(stampsRequired, rewardName);
    let currentIndex = 0;
    for (let i = 0; i < milestones.length; i++) {
        if (total >= milestones[i].min) currentIndex = i;
    }
    const current = milestones[currentIndex];
    const next = milestones[currentIndex + 1] || null;
    const progressPct = next
        ? Math.min(100, Math.round(((total - current.min) / Math.max(1, next.min - current.min)) * 100))
        : 100;
    const remaining = next ? Math.max(0, next.min - total) : 0;

    return { total, milestones, current, currentIndex, next, progressPct, remaining };
}

function getProfileTotalVisits(profile) {
    return Math.max(0, Number(profile?.total_visits) || 0);
}

function getRedeemableRewards(stamps, stampsRequired = 10) {
    const req = Math.max(1, Number(stampsRequired) || 10);
    return Math.floor(Math.max(0, Number(stamps) || 0) / req);
}

function renderStatusBadge(status) {
    const s = String(status || '').toLowerCase();
    const cls = s === 'approved' ? 'badge-approved'
        : s === 'pending' ? 'badge-pending'
        : s === 'rejected' ? 'badge-rejected'
        : 'badge-gold';
    const label = s.replace(/_/g, ' ') || 'unknown';
    return `<span class="badge ${cls}">${esc(label)}</span>`;
}

// Custom dark/gold confirmation modal (replaces native browser confirm dialogs)
function askConfirm({
    title = 'Please confirm',
    message = '',
    confirmText = 'Confirm',
    cancelText = 'Cancel',
    danger = false
} = {}) {
    return new Promise((resolve) => {
        if (document.querySelector('.modal-backdrop')) return resolve(false);
        const overlay = document.createElement('div');
        overlay.className = 'modal-backdrop';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.innerHTML = `
            <div class="modal">
                <h3>${esc(title)}</h3>
                <p class="modal-body">${esc(message)}</p>
                <div class="modal-actions">
                    <button type="button" class="btn btn-ghost" data-choice="cancel">${esc(cancelText)}</button>
                    <button type="button" class="btn ${danger ? 'btn-danger-solid' : ''}" data-choice="ok">${esc(confirmText)}</button>
                </div>
            </div>`;

        const close = (result) => {
            overlay.classList.add('closing');
            document.removeEventListener('keydown', onKey);
            setTimeout(() => overlay.remove(), 220);
            resolve(result);
        };
        const onKey = (e) => {
            if (e.key === 'Escape') close(false);
        };

        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) return close(false);
            const btn = e.target.closest('button[data-choice]');
            if (btn) close(btn.dataset.choice === 'ok');
        });
        document.addEventListener('keydown', onKey);
        document.body.appendChild(overlay);
        overlay.querySelector('[data-choice="ok"]')?.focus();
    });
}
