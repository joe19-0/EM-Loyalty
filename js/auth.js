const form = document.getElementById('auth-form');
const message = document.getElementById('message');
const submit = document.getElementById('submit');
const nameBox = document.getElementById('name-box');
let mode = 'login';

function show(text, ok = false) {
  message.textContent = text;
  message.classList.toggle('ok', ok);
}

document.querySelectorAll('.tab').forEach((tab) => tab.addEventListener('click', () => {
  mode = tab.dataset.mode;
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
  const signup = mode === 'signup';
  nameBox.classList.toggle('hidden', !signup);
  form.full_name.required = signup;
  form.phone.required = signup;
  form.phone.disabled = !signup;
  form.password.autocomplete = signup ? 'new-password' : 'current-password';
  submit.textContent = signup ? 'Create account' : 'Log in';
  show('');
}));

async function redirectIfLoggedIn() {
  const me = await getProfile();
  if (me) goHome(me.role);
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  submit.disabled = true;
  show('');
  const email = form.email.value.trim();
  const password = form.password.value;
  try {
    const { data, error } = mode === 'signup'
      ? await sb.auth.signUp({
        email, password,
        options: {
          data: {
            full_name: form.full_name.value.trim(),
            phone: form.phone.value.trim()
          }
        }
      })
      : await sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
    if (data.session) await redirectIfLoggedIn();
    else show('Check your email to confirm your account, then log in.', true);
  } catch (error) {
    show(error.message.includes('Database error saving new user')
      ? 'Could not create the account. This mobile number may already be registered.'
      : error.message);
  } finally {
    submit.disabled = false;
  }
});

redirectIfLoggedIn().catch((error) => show(error.message));
