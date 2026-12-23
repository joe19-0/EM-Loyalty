// Load after supabase.js
async function signOutClean() {
    await sb.auth.signOut({ scope: 'local' });
    location.replace('index.html');
}

async function guard(...roles) {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) { location.replace('index.html'); return null; }
    const { data: me, error } = await sb.from('profiles')
        .select('*').eq('id', session.user.id).maybeSingle();
    if (error) { toast(error.message); return null; }
    if (!me || !PAGES[me.role]) { await signOutClean(); return null; }
    if (!roles.includes(me.role)) { location.replace(PAGES[me.role]); return null; }
    const logoutBtn = document.getElementById('logout');
    if (logoutBtn) logoutBtn.onclick = logout;
    return me;
}

// Returns the data of a Supabase call, or shows its error
async function run(query) {
    const { data, error } = await query;
    if (error) { toast(error.message); throw error; }
    return data;
}

const when = (d) => new Date(d).toLocaleString();
const $ = (id) => document.getElementById(id);
    