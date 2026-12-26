const form = document.getElementById('auth-form');
const message = document.getElementById('message');
const submit = document.getElementById('submit');
const phoneBox = document.getElementById('phone-box');

// Deterministic domain used for BOTH signup and login
const SYNTHETIC_DOMAIN = 'gmail.com';
const EG_PHONE_RE = /^01[0125][0-9]{8}$/;
let mode = 'login';

function show(text, ok = false) {
  if (!message) return;
  message.textContent = text;
  message.classList.toggle('ok', ok);
}

// Deterministic username normalization -> synthetic email for Supabase Auth
// Example: "Sara Ahmed!" -> "sara-ahmed" -> "sara-ahmed@gmail.com"
function normalizeUsername(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')     // strip accents
    .replace(/[^a-z0-9._-]+/g, '-')      // spaces/symbols -> hyphen
    .replace(/^[._-]+|[._-]+$/g, '')     // trim edge punctuation
    .replace(/-{2,}/g, '-');             // collapse repeated hyphens
}

function toAuthEmail(normalized) {
  return `${normalized}@${SYNTHETIC_DOMAIN}`;
}

function friendlyAuthError(rawMessage, isSignup) {
  const msg = String(rawMessage || '').trim();
  const low = msg.toLowerCase();

  if (low.includes('database error saving new user')) {
    return 'Could not create the account (database trigger error). This username or mobile number may already be registered.';
  }
  if (low.includes('already registered') || low.includes('already exists') || low.includes('user_already_exists')) {
    return 'This username is already taken. Please choose another one or log in.';
  }
  if (low.includes('invalid login credentials')) {
    return 'Incorrect username or password.';
  }
  if (low.includes('email not confirmed')) {
    return 'Account is not confirmed yet. Disable "Confirm email" in Supabase → Authentication → Providers → Email.';
  }
  if (low.includes('invalid') && low.includes('email')) {
    return 'Please enter a valid username using letters or numbers.';
  }
  if (low.includes('password') && low.includes('6')) {
    return 'Password must be at least 6 characters long.';
  }
  return msg
    .replace(/\bemail address\b/gi, 'username')
    .replace(/\bemail\b/gi, 'username')
    || (isSignup ? 'Could not create your account. Please try again.' : 'Could not log in. Please try again.');
}

async function fetchProfileById(userId, retryOnce = false) {
  const { data, error } = await sb
    .from('profiles')
    .select('id, role')
    .eq('id', userId)
    .maybeSingle();

  if (error) {
    console.error('[EM Auth] Profile query error:', error);
    throw error;
  }
  if (!data && retryOnce) {
    // Give the on_auth_user_created trigger a brief moment to finish committing
    await new Promise((r) => setTimeout(r, 400));
    return fetchProfileById(userId, false);
  }
  return data;
}

async function handleSessionRedirect(session, { fromSubmit = false, retryProfile = false } = {}) {
  if (!session?.user?.id) return false;
  if (fromSubmit) clearRedirectGuard();

  const me = await fetchProfileById(session.user.id, retryProfile);
  if (!me) {
    const errText = 'Account signed in, but no row was found in public.profiles. Check the on_auth_user_created trigger in Supabase.';
    console.error('[EM Auth]', errText, { userId: session.user.id });
    show(errText);
    return false;
  }
  if (!PAGES[me.role]) {
    const errText = `Account role "${me.role || 'empty'}" is not valid. Please contact the owner.`;
    console.error('[EM Auth]', errText, me);
    show(errText);
    return false;
  }
  if (!goHome(me.role)) {
    show('Redirect paused to prevent a reload loop. Please refresh once or check console.');
    return false;
  }
  return true;
}

async function redirectIfLoggedIn() {
  const { data: { session }, error } = await sb.auth.getSession();
  if (error) {
    console.error('[EM Auth] getSession error:', error);
    show(friendlyAuthError(error.message, false));
    return;
  }
  if (!session) return;
  await handleSessionRedirect(session, { fromSubmit: false, retryProfile: false });
}

document.querySelectorAll('.tab').forEach((tab) => tab.addEventListener('click', () => {
  mode = tab.dataset.mode;
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
  const signup = mode === 'signup';
  phoneBox.classList.toggle('hidden', !signup);
  form.phone.required = signup;
  form.phone.disabled = !signup;
  form.username.autocomplete = signup ? 'name' : 'username';
  form.password.autocomplete = signup ? 'new-password' : 'current-password';
  submit.textContent = signup ? 'Create account' : 'Log in';
  show('');
}));

if (form) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    event.stopPropagation();

    submit.disabled = true;
    show('');

    const isSignup = mode === 'signup';
    const displayName = form.username.value.trim();
    const username = normalizeUsername(displayName);
    const password = form.password.value;
    const phone = isSignup ? form.phone.value.trim() : '';

    if (!username || username.length < 2) {
      show('Please enter a valid username (at least 2 letters or numbers).');
      submit.disabled = false;
      return;
    }

    if (isSignup && !EG_PHONE_RE.test(phone)) {
      show('Please enter a valid 11-digit Egyptian mobile number (e.g. 01012345678).');
      submit.disabled = false;
      return;
    }

    const syntheticEmail = toAuthEmail(username);

    try {
      const { data, error } = isSignup
        ? await sb.auth.signUp({
            email: syntheticEmail,
            password,
            options: {
              data: {
                full_name: displayName,
                username,
                phone
              }
            }
          })
        : await sb.auth.signInWithPassword({
            email: syntheticEmail,
            password
          });

      if (error) {
        console.error(`[EM Auth] ${isSignup ? 'signUp' : 'signIn'} error:`, error);
        throw error;
      }

      if (data?.session) {
        await handleSessionRedirect(data.session, { fromSubmit: true, retryProfile: isSignup });
      } else {
        const msg = isSignup
          ? 'Account created, but no active session was returned. Disable "Confirm email" in Supabase → Authentication → Providers → Email, then log in.'
          : 'Login succeeded, but no session was returned. Please try again.';
        console.warn('[EM Auth] Missing session after auth:', { isSignup, user: data?.user?.id || null });
        show(msg, isSignup);
      }
    } catch (error) {
      show(friendlyAuthError(error?.message, isSignup));
    } finally {
      submit.disabled = false;
    }
  });
} else {
  console.error('[EM Auth] #auth-form element not found.');
}

redirectIfLoggedIn().catch((error) => {
  console.error('[EM Auth] Startup redirect error:', error);
  show(friendlyAuthError(error?.message, false));
});
