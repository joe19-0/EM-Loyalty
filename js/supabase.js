// Shared by every page
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const PAGES = { owner: 'owner.html', cashier: 'cashier.html', customer: 'customer.html' };

async function getProfile() {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return null;
    const { data, error } = await sb.from('profiles').select('*').eq('id', session.user.id).single();
    if (error) throw error;
    return data;
}

const goHome = (role) => location.replace(PAGES[role] || 'index.html');

// Use at the top of protected pages: const me = await requireRole('owner');
async function requireRole(...roles) {
    const me = await getProfile();
    if (!me) { location.replace('index.html'); return null; }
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
