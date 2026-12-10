# 006b: Agent tabs fill a login only on the saved site

**What to build:** When the user opens a web asset, Conduit fills the asset's username and password into the first page each tab of that session loads. Found while building 006: the fill never looked at the page's address or at who opened the tab, so an agent could call `website_create_tab` on the user's session with any address, the login was filled into that page, and the agent could read it back with `website_read_content` or `website_execute_js`. The fill also went into whichever tab was in front, not the tab whose page loaded, so a user tab finishing its load could fill an agent tab that had just been put in front. Now a tab an agent opened is filled only while its page is on the site saved in the asset (the secret typing rule's match: same host and port, a site saved with https matches only https pages). A tab counts as an agent tab when a socket request (any agent, outside or started by Conduit) opened it, sent it input or script (navigate, click, type, keys, mouse, fill input, click element, run script, back, forward, reload), or when page script in such a tab opened it as a popup. Requests that only read a page do not make a tab an agent tab. Tabs the user opens fill exactly as before, including sign-in pages at another address such as company single sign-on. The fill goes into the tab whose page loaded, and the check runs again before every fill, so a two-step login stops before the password if the page has left the saved site. The Autofill button follows the same rule. Agents that need to sign in elsewhere type a secret ref, which asks the user off the site under the secret typing rule. It stays on the private integration branch until the whole rework ships.

**Blocked by:** 006 (Secret typing rule (the leak fix))

**Status:** done (built and tested)

**Phase:** Phase 1: Secret rule fix and external agent approval

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Before any fix: a test at the web session manager and its page-load handler shows a tab an agent opened on another address getting the asset's login, and fails for that reason.
- [x] Before any fix: list every place an asset's username, password or one-time code is sent into a web page, and record which ones are covered.
- [x] Unit, the fill rule (one small pure function using `pageMatchesSite`): a user tab fills anywhere; an agent tab fills only on the saved site; no saved site or no page means no fill for an agent tab.
- [x] Unit, at the web session manager and page-load handler: an agent tab on another site gets no login and on the saved site does; the decision uses the page that loaded after redirects; an agent navigating the user tab before its first page loads gets no login there; the login goes into the tab whose page loaded; popups from agent tabs, and from user tabs an agent sent input or script to, are agent tabs; a popup from an untouched user tab fills as before; every driving request marks the tab and every reading request does not; a session an agent made has no asset and fills nothing; a two-step login stops before the password when the page leaves the saved site; the Autofill button refuses an agent tab off the site and fills a user tab as before.
- [x] Who opened a tab is decided from main-process facts only (the request caller marking), never from anything the caller sends.
- [x] Live suite `approvals`, scenario `agent-tab-login`: a tab an outside program opens on another site gets no login; a tab it opens on the saved site does.
- [x] The features doc says agent tabs fill a login only on the site saved in the asset, in neutral words.
- [x] Nothing from this ticket goes to a public branch.
- [x] Mutation run (StrykerJS, security config) on the new fill rule (added to `securityParts`) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [x] Merged to the private integration branch, tests green, type check and build pass.
