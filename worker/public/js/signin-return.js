// Where the emailed sign-in link takes a person afterwards, and which sign-in (the app's or the console's) it signs them into.
// The page that asked for the link remembers its own address (js/auth-ui.js); the link then lands on /signin/, which uses this to send
// the person back to the page they started on. Only known pages are allowed, so a saved value can never send someone elsewhere.
export const RETURN_PAGES = /^\/(app|admin|organiser|offices|resident|security|manager|join|residence\/join)\/(#[A-Za-z0-9~_-]{0,80})?$/;

export const returnPath = (saved) => (saved && typeof saved.ret === 'string' && RETURN_PAGES.test(saved.ret) ? saved.ret : '/app/');

// Organisers, Business admins, security and managers sign in to the console; everyone else, including residents, to the app.
export const areaFor = (saved) => (/^\/(organiser|offices|security|manager)\//.test(returnPath(saved)) ? 'console' : 'app');
