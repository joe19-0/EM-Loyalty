// Load after supabase.js
async function signOutClean() {
    clearRedirectGuard();
    try { await sb.auth.signOut({ scope: 'local' }); } catch { /* ignore */ }
    location.replace('index.html');
}

function showGuardError(title, detail) {
    if (window.markPageReady) markPageReady();
    const main = document.querySelector('main');
    if (!main) {
        toast(detail || title);
        return;
    }
    main.innerHTML = `
        <section class="card" style="max-width:520px;margin:3rem auto;text-align:center;">
            <h2>${esc(title)}</h2>
            <p class="card-sub" style="margin:.4rem 0 1.2rem">${esc(detail)}</p>
            <div class="actions" style="justify-content:center">
                <button type="button" class="btn btn-ghost" id="guard-retry">Retry</button>
                <button type="button" class="btn" id="guard-logout">Log out</button>
            </div>
        </section>`;
    const retryBtn = document.getElementById('guard-retry');
    const logoutBtn = document.getElementById('guard-logout');
    if (retryBtn) retryBtn.onclick = () => { clearRedirectGuard(); location.reload(); };
    if (logoutBtn) logoutBtn.onclick = signOutClean;
}

async function guard(...roles) {
    try {
        const { data: { session }, error: sessErr } = await sb.auth.getSession();
        if (sessErr) {
            showGuardError('Session error', sessErr.message || 'Could not verify your session.');
            return null;
        }
        if (!session) {
            if (canRedirect('index.html')) {
                location.replace('index.html');
            } else {
                showGuardError('Not logged in', 'Please log in from the home page to continue.');
            }
            return null;
        }

        const { data: me, error } = await sb.from('profiles')
            .select('*')
            .eq('id', session.user.id)
            .maybeSingle();

        if (error) {
            showGuardError('Could not load profile', error.message || 'Please try again.');
            return null;
        }

        if (!me) {
            showGuardError(
                'Profile not found',
                'Your login succeeded, but no profile row exists yet. Ask the owner to check the database trigger.'
            );
            return null;
        }

        if (!PAGES[me.role]) {
            showGuardError(
                'Invalid account role',
                `Unrecognized role "${me.role || 'empty'}". Please contact the owner.`
            );
            return null;
        }

        if (!roles.includes(me.role)) {
            const target = PAGES[me.role];
            if (canRedirect(target)) {
                location.replace(target);
            } else {
                showGuardError(
                    'Access denied',
                    'Your account does not have permission to view this page.'
                );
            }
            return null;
        }

        clearRedirectGuard();
        const logoutBtn = document.getElementById('logout');
        if (logoutBtn) logoutBtn.onclick = signOutClean;
        return me;
    } catch (e) {
        showGuardError('Unable to load page', e?.message || 'An unexpected error occurred.');
        return null;
    }
}

// Returns the data of a Supabase call, or shows its error
async function run(query) {
    const { data, error } = await query;
    if (error) { toast(error.message); throw error; }
    return data;
}

const when = (d) => new Date(d).toLocaleString();
const $ = (id) => document.getElementById(id);
