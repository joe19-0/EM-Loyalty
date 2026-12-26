// Shared by every page
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const PAGES = { owner: 'owner.html', cashier: 'cashier.html', customer: 'customer.html' };

async function getProfile() {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return null;
    const { data, error } = await sb.from('profiles')
        .select('*')
        .eq('id', session.user.id)
        .maybeSingle();
    if (error) throw error;
    return data;
}

function getCurrentPage() {
    const path = location.pathname.split('/').pop() || 'index.html';
    return path.toLowerCase();
}

const REDIRECT_KEY = 'em_last_redirect';
function canRedirect(target) {
    if (!target) return false;
    const cleanTarget = String(target).toLowerCase();
    if (getCurrentPage() === cleanTarget) return false;

    try {
        const raw = sessionStorage.getItem(REDIRECT_KEY);
        const now = Date.now();
        if (raw) {
            const info = JSON.parse(raw);
            // If we already bounced more than 2 times in 4 seconds, stop redirecting.
            if (now - info.ts < 4000 && info.count >= 2) {
                return false;
            }
            const count = now - info.ts < 4000 ? info.count + 1 : 1;
            sessionStorage.setItem(REDIRECT_KEY, JSON.stringify({ target: cleanTarget, ts: now, count }));
        } else {
            sessionStorage.setItem(REDIRECT_KEY, JSON.stringify({ target: cleanTarget, ts: now, count: 1 }));
        }
    } catch { /* ignore storage errors */ }
    return true;
}

function clearRedirectGuard() {
    try { sessionStorage.removeItem(REDIRECT_KEY); } catch { /* ignore */ }
}

const goHome = (role) => {
    const target = PAGES[role];
    if (!target) return false;
    if (!canRedirect(target)) return false;
    location.replace(target);
    return true;
};

// Use at the top of protected pages: const me = await requireRole('owner');
async function requireRole(...roles) {
    const me = await getProfile();
    if (!me) {
        if (canRedirect('index.html')) location.replace('index.html');
        return null;
    }
    if (!roles.includes(me.role)) { goHome(me.role); return null; }
    return me;
}

async function logout() {
    await sb.auth.signOut();
    location.replace('index.html');
}

// Always escape user text before putting it in innerHTML
const esc = (text) => String(text ?? '').replace(/[&<>"']/g,
    (c) => `&#${c.charCodeAt(0)};`);

let _toastTimer = null;
function toast(text) {
    document.querySelectorAll('.toast').forEach((n) => n.remove());
    clearTimeout(_toastTimer);
    const el = document.createElement('div');
    el.className = 'toast';
    el.setAttribute('role', 'status');
    el.textContent = text;
    document.body.appendChild(el);
    _toastTimer = setTimeout(() => el.remove(), 3500);
}
