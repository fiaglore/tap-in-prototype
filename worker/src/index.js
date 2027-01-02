// Tap In: one Worker serves the API (/api/*) and, through the ASSETS binding, the website in /public.

import { HttpError, nowSec } from './lib/util.js';
import { checkOrigin, json } from './lib/http.js';
import { currentUser } from './lib/session.js';
import { emailConfigured, otpMode, smsConfigured } from './lib/otp-delivery.js';
import * as auth from './routes/auth.js';
import * as me from './routes/me.js';
import * as events from './routes/events.js';
import * as gate from './routes/gate.js';
import * as publicSale from './routes/public.js';
import * as stewards from './routes/stewards.js';
import * as guests from './routes/guests.js';
import * as attendance from './routes/attendance.js';
import * as walletPasses from './routes/wallet-passes.js';
import { walletConfig } from './lib/wallet.js';
import * as wallet from './routes/wallet.js';
import * as vendors from './routes/vendors.js';
import * as till from './routes/till.js';
import { PAYMENT_API, PAYMENT_PAGES, paymentsOff } from './lib/money.js';
import * as photo from './routes/photo.js';
import * as cover from './routes/cover.js';
import * as orders from './routes/orders.js';
import * as payout from './routes/payout.js';
import * as transfers from './routes/transfers.js';
import * as resale from './routes/resale.js';
import * as discounts from './routes/discounts.js';
import * as mfa from './routes/mfa.js';
import * as apikeys from './routes/apikeys.js';
import * as v1 from './routes/v1.js';
import * as officeRoutes from './routes/office.js';
import * as checkin from './routes/checkin.js';
import * as notifications from './routes/notifications.js';
import * as perfRoutes from './routes/performance.js';
import { authenticateKey } from './routes/apikeys.js';
import { flush as flushWebhooks } from './lib/outbound.js';
import { withBrandMeta } from './lib/brand-meta.js';
import { isApkPath, serveApk } from './lib/apk.js';
import { remindAbsences, remindExits, askFeedback, remindEvents, remindExpiring } from './lib/reminders.js';
import { checkoutMode } from './lib/payments/provider.js';
import { audience, routeByHost } from './lib/hosts.js';
import { requireStaff } from './lib/staff.js';
import { enforceTier } from './lib/tiers.js';
import * as adminSupport from './routes/admin-support.js';
import * as adminRequests from './routes/admin-requests.js';
import * as adminOrders from './routes/admin-orders.js';
import * as notice from './routes/notice.js';
import * as messages from './routes/messages.js';
import * as waitlist from './routes/waitlist.js';
import { purgeErrors, recordError } from './lib/errors.js';
import { CHAT_KEEP_DAYS, ENTRY_LOG_KEEP_DAYS, JOIN_REQUEST_KEEP_DAYS, REMOVED_RESIDENT_KEEP_DAYS, REQUEST_KEEP_DAYS, VISIT_KEEP_DAYS } from './lib/residence.js';
import { endExpiredVisits } from './routes/residence-visits.js';
import * as admin from './routes/admin.js';
import * as adminProducts from './routes/admin-products.js';
import { productOf, readBodyForLog, recordActivity } from './lib/activity.js';
import * as residence from './routes/residence.js';
import * as visits from './routes/residence-visits.js';
import * as join from './routes/residence-join.js';
import * as notices from './routes/residence-notices.js';
import * as reports from './routes/residence-reports.js';
import * as parcels from './routes/residence-parcels.js';
import * as svc from './routes/residence-services.js';
import * as feedback from './routes/feedback.js';
import * as buyingRules from './routes/buying-rules.js';
import * as phone from './routes/phone.js';
import { turnstileOn } from './lib/turnstile.js';
import * as chat from './routes/residence-chat.js';
import * as regulars from './routes/residence-regulars.js';
import { chatCleanup } from './routes/residence-chat.js';
import { NOTICE_KEEP_DAYS } from './routes/residence-notices.js';
import { REPORT_KEEP_DAYS } from './routes/residence-reports.js';
import { PARCEL_KEEP_DAYS } from './routes/residence-parcels.js';
import { CHARGE_KEEP_DAYS } from './routes/residence-services.js';
import * as requests from './routes/residence-requests.js';

// [method, path, auth, handler]. auth "user" needs a signed-in session; gate routes check their own key.
const ROUTES = [
  ['GET', '/api/config', 'none', ({ env, request }) => json({ audience: audience(request, env), office_url: env.OFFICE_HOST ? `https://${String(env.OFFICE_HOST).trim()}/start/` : null, residence_url: env.RESIDENCE_HOST ? `https://${String(env.RESIDENCE_HOST).trim()}/start/` : null, otp_mode: otpMode(env), sms: smsConfigured(env), turnstile_site_key: turnstileOn(env) ? String(env.TURNSTILE_SITE_KEY) : null, email: emailConfigured(env), checkout: checkoutMode(env), payments: !paymentsOff(env), wallet: walletConfig(env), configured: isConfigured(env), ...(otpMode(env) === 'firebase' && !env.FIREBASE_API_KEY ? { delivery_problem: 'FIREBASE_API_KEY is not set' } : {}), ...(isConfigured(env) ? {} : { problem: !env.SECRET_PEPPER ? 'SECRET_PEPPER is not set on the running Worker' : 'SECRET_PEPPER is set but shorter than 32 characters (length ' + String(env.SECRET_PEPPER).length + ')' }) })],
  ['GET', '/api/notice', 'none', notice.publicNotice],
  ['POST', '/api/auth/otp/request', 'none', auth.otpRequest],
  ['POST', '/api/auth/staff/request', 'none', auth.staffOtpRequest],
  ['POST', '/api/auth/otp/verify', 'none', auth.otpVerify],
  ['POST', '/api/auth/email-link/complete', 'none', auth.emailLinkComplete],
  ['POST', '/api/auth/app/redeem', 'none', auth.appRedeem],
  ['POST', '/api/auth/console/link', 'none', auth.linkConsole],
  ['POST', '/api/auth/app/link', 'none', auth.linkApp],
  ['POST', '/api/auth/logout', 'none', auth.logout],

  ['GET', '/api/me', 'user', me.me],
  // Tap In Residence (gated estates): estates, houses, residents, staff.
  ['GET', '/api/residence/me', 'user', residence.me],
  ['GET', '/api/residence/estates', 'user', residence.listEstates],
  ['POST', '/api/residence/estates', 'user', residence.createEstate],
  ['GET', '/api/residence/estates/:id', 'user', residence.getEstate],
  ['PATCH', '/api/residence/estates/:id', 'user', residence.patchEstate],
  ['GET', '/api/residence/estates/:id/units', 'user', residence.listUnits],
  ['POST', '/api/residence/estates/:id/units', 'user', residence.addUnits],
  ['PATCH', '/api/residence/estates/:id/units/:unitId', 'user', residence.renameUnit],
  ['DELETE', '/api/residence/estates/:id/units/:unitId', 'user', residence.deleteUnit],
  ['GET', '/api/residence/estates/:id/residents', 'user', residence.listResidents],
  ['POST', '/api/residence/estates/:id/residents', 'user', residence.addResident],
  ['POST', '/api/residence/estates/:id/residents/import', 'user', residence.importResidents],
  ['PATCH', '/api/residence/estates/:id/residents/:rid', 'user', residence.patchResident],
  ['POST', '/api/residence/estates/:id/residents/:rid/remove', 'user', residence.removeResident],
  ['GET', '/api/residence/estates/:id/staff', 'user', residence.listStaff],
  ['POST', '/api/residence/estates/:id/staff', 'user', residence.addStaff],
  ['POST', '/api/residence/estates/:id/staff/:sid/remove', 'user', residence.removeStaff],
  // Residents registering themselves from a shared link
  ['POST', '/api/residence/join/info', 'none', join.joinInfo],
  ['POST', '/api/residence/join/houses', 'user', join.joinHouses],
  ['POST', '/api/residence/join/request', 'user', join.joinRequest],
  ['GET', '/api/residence/estates/:id/join', 'user', join.getJoin],
  ['POST', '/api/residence/estates/:id/join', 'user', join.setJoin],
  ['POST', '/api/residence/estates/:id/join/rotate', 'user', join.rotateJoin],
  ['GET', '/api/residence/estates/:id/join/requests', 'user', join.listJoinRequests],
  ['POST', '/api/residence/estates/:id/join/requests/:rid/approve', 'user', join.approveJoin],
  ['POST', '/api/residence/estates/:id/join/requests/:rid/decline', 'user', join.declineJoin],
  // Phase 2: visits and the gate
  ['GET', '/api/residence/words/suggest', 'user', visits.suggestWords],
  ['GET', '/api/residence/visits', 'user', visits.myVisits],
  ['POST', '/api/residence/visits', 'user', visits.createVisit],
  ['POST', '/api/residence/visits/:id/cancel', 'user', visits.cancelVisit],
  ['GET', '/api/residence/estates/:id/gate/houses', 'user', visits.gateHouses],
  ['POST', '/api/residence/estates/:id/gate/check', 'user', visits.gateCheck],
  ['POST', '/api/residence/estates/:id/gate/admit', 'user', visits.gateAdmit],
  ['POST', '/api/residence/estates/:id/gate/refuse', 'user', visits.gateRefuse],
  ['POST', '/api/residence/estates/:id/gate/requests', 'user', requests.createRequest],
  ['GET', '/api/residence/estates/:id/gate/requests/:rid', 'user', requests.getRequest],
  ['POST', '/api/residence/estates/:id/gate/requests/:rid/cancel', 'user', requests.cancelRequest],
  ['GET', '/api/residence/requests', 'user', requests.myRequests],
  ['POST', '/api/residence/requests/:id/approve', 'user', requests.approveRequest],
  ['POST', '/api/residence/requests/:id/deny', 'user', requests.denyRequest],
  ['GET', '/api/residence/estates/:id/gate/log', 'user', visits.gateLog],
  ['GET', '/api/residence/regulars', 'user', regulars.list],
  ['POST', '/api/residence/regulars', 'user', regulars.create],
  ['PATCH', '/api/residence/regulars/:id', 'user', regulars.patch],
  ['POST', '/api/residence/regulars/:id/pause', 'user', regulars.pause],
  ['POST', '/api/residence/regulars/:id/word', 'user', regulars.newWord],
  ['DELETE', '/api/residence/regulars/:id', 'user', regulars.remove],
  ['GET', '/api/residence/chat/unread', 'user', chat.unread],
  ['GET', '/api/residence/chat', 'user', chat.residentThread],
  ['POST', '/api/residence/chat', 'user', chat.residentSend],
  ['GET', '/api/residence/estates/:id/chat', 'user', chat.guardThreads],
  ['GET', '/api/residence/estates/:id/chat/:tid', 'user', chat.guardThread],
  ['POST', '/api/residence/estates/:id/chat/:tid', 'user', chat.guardSend],
  ['GET', '/api/residence/notices', 'user', notices.mine],
  ['POST', '/api/residence/estates/:id/charges', 'user', svc.createCharge],
  ['GET', '/api/residence/estates/:id/charges', 'user', svc.listCharges],
  ['GET', '/api/residence/estates/:id/charges/:cid', 'user', svc.chargeDetail],
  ['POST', '/api/residence/estates/:id/charges/:cid/items/:iid', 'user', svc.setItem],
  ['POST', '/api/residence/estates/:id/charges/:cid/remind', 'user', svc.remind],
  ['DELETE', '/api/residence/estates/:id/charges/:cid', 'user', svc.deleteCharge],
  ['GET', '/api/residence/charges', 'user', svc.myCharges],
  ['GET', '/api/residence/estates/:id/amenities', 'user', svc.listAmenities],
  ['POST', '/api/residence/estates/:id/amenities', 'user', svc.createAmenity],
  ['PATCH', '/api/residence/estates/:id/amenities/:aid', 'user', svc.patchAmenity],
  ['GET', '/api/residence/estates/:id/bookings', 'user', svc.listBookings],
  ['POST', '/api/residence/estates/:id/bookings/:bid/cancel', 'user', svc.managerCancel],
  ['GET', '/api/residence/amenities', 'user', svc.myAmenities],
  ['GET', '/api/residence/amenities/:id/slots', 'user', svc.slots],
  ['POST', '/api/residence/amenities/:id/book', 'user', svc.book],
  ['POST', '/api/residence/bookings/:id/cancel', 'user', svc.cancelMine],
  ['POST', '/api/residence/estates/:id/parcels', 'user', parcels.log],
  ['GET', '/api/residence/estates/:id/parcels', 'user', parcels.list],
  ['POST', '/api/residence/estates/:id/parcels/:pid/collect', 'user', parcels.collect],
  ['GET', '/api/residence/parcels', 'user', parcels.mine],
  ['POST', '/api/residence/reports', 'user', reports.create],
  ['GET', '/api/residence/reports', 'user', reports.mine],
  ['GET', '/api/residence/estates/:id/reports', 'user', reports.list],
  ['POST', '/api/residence/estates/:id/reports/:rid', 'user', reports.update],
  ['GET', '/api/residence/estates/:id/notices', 'user', notices.listManaged],
  ['POST', '/api/residence/estates/:id/notices', 'user', notices.post],
  ['PATCH', '/api/residence/estates/:id/notices/:nid', 'user', notices.patch],
  ['POST', '/api/residence/estates/:id/notices/:nid/pin', 'user', notices.pin],
  ['DELETE', '/api/residence/estates/:id/notices/:nid', 'user', notices.remove],
  ['GET', '/api/residence/estates/:id/log', 'user', visits.managerLog],
  ['GET', '/api/residence/estates/:id/log.csv', 'user', visits.managerLogCsv],
  ['PATCH', '/api/me', 'user', auth.patchMe],
  ['DELETE', '/api/me', 'user', auth.deleteMe],
  ['GET', '/api/me/history', 'user', me.history],
  ['GET', '/api/me/photo', 'user', photo.getPhoto],
  ['PUT', '/api/me/photo', 'user', photo.putPhoto],
  ['DELETE', '/api/me/photo', 'user', photo.deletePhoto],
  ['POST', '/api/claim', 'user', me.claim],
  ['GET', '/api/me/passes/:id/live', 'user', me.liveCode],

  ['GET', '/api/events', 'user', events.listEvents],
  ['POST', '/api/events', 'user', events.createEvent],
  ['GET', '/api/events/:id', 'user', events.getEvent],
  ['PATCH', '/api/events/:id', 'user', events.patchEvent],
  ['PATCH', '/api/events/:id/tiers/:tierId', 'user', events.patchTier],
  ['DELETE', '/api/events/:id/tiers/:tierId', 'user', events.deleteTier],
  ['POST', '/api/events/:id/tiers', 'user', events.addTier],
  ['PUT', '/api/events/:id/cover', 'user', cover.putCover],
  ['DELETE', '/api/events/:id/cover', 'user', cover.deleteCover],
  ['POST', '/api/events/:id/zones', 'user', events.addZone],
  ['PATCH', '/api/events/:id/zones/:zoneId', 'user', events.renameZone],
  ['DELETE', '/api/events/:id/zones/:zoneId', 'user', events.deleteZone],
  ['GET', '/api/events/:id/scans', 'user', events.listScans],
  ['POST', '/api/events/:id/gate-key', 'user', events.rotateGateKey],
  ['GET', '/api/events/:id/stewards', 'user', stewards.listStewards],
  ['POST', '/api/events/:id/stewards', 'user', stewards.createSteward],
  ['POST', '/api/events/:id/stewards/:stewardId/revoke', 'user', stewards.revokeSteward],
  ['GET', '/api/events/:id/report', 'user', stewards.eventReport],
  ['GET', '/api/events/:id/guests', 'user', guests.listGuests],
  ['POST', '/api/events/:id/guests', 'user', guests.addInvitations],
  ['POST', '/api/events/:id/guests/import', 'user', guests.importGuests],
  ['GET', '/api/events/:id/wristbands', 'user', guests.listWristbandPeople],
  ['POST', '/api/events/:id/wristbands', 'user', guests.makeWristbands],
  ['POST', '/api/events/:id/guests/:guestId/revoke', 'user', guests.revokeGuest],
  ['POST', '/api/invitation', 'none', guests.openInvitation],
  ['POST', '/api/invitation/rsvp', 'none', guests.rsvp],
  ['POST', '/api/invitation/push', 'none', guests.guestPushOn],
  ['POST', '/api/invitation/push/off', 'none', guests.guestPushOff],
  ['POST', '/api/invitation/pending', 'none', guests.guestPending],
  ['GET', '/api/invitation/wallet/:provider', 'none', walletPasses.invitationWallet],
  ['GET', '/api/me/passes/:id/wallet/:provider', 'user', walletPasses.passWallet],
  ['GET', '/api/events/:id/scans.csv', 'user', stewards.scansCsv],
  ['GET', '/api/events/:id/invites', 'user', events.listInvites],
  ['POST', '/api/events/:id/invites', 'user', events.createInvites],
  ['POST', '/api/events/:id/invites/:inviteId/revoke', 'user', events.revokeInvite],
  ['POST', '/api/events/:id/people', 'user', events.addPeople],
  ['GET', '/api/events/:id/attendees', 'user', events.listAttendees],
  ['POST', '/api/events/:id/passes/:passId/revoke', 'user', events.revokePass],

  ['GET', '/api/gate/info', 'none', gate.gateInfo],
  ['POST', '/api/gate/scan', 'none', gate.gateScan],
  ['GET', '/api/gate/list', 'none', gate.gateList],
  ['POST', '/api/gate/sync', 'none', gate.gateSync],
  ['POST', '/api/gate/walkin', 'none', gate.gateWalkin],
  ['GET', '/api/events/:id/visitors', 'user', guests.listVisitors],
  ['GET', '/api/events/:id/departments', 'user', officeRoutes.listDepartments],
  ['POST', '/api/events/:id/departments', 'user', officeRoutes.createDepartment],
  ['PATCH', '/api/events/:id/departments/:depId', 'user', officeRoutes.renameDepartment],
  ['DELETE', '/api/events/:id/departments/:depId', 'user', officeRoutes.deleteDepartment],
  ['POST', '/api/events/:id/people/profile', 'user', officeRoutes.setProfile],
  ['POST', '/api/events/:id/visitors/:guestId/checkout', 'user', officeRoutes.checkoutVisitor],
  ['GET', '/api/events/:id/on-site', 'user', officeRoutes.onSite],
  ['GET', '/api/events/:id/buying-rules', 'user', buyingRules.get],
  ['PATCH', '/api/events/:id/buying-rules', 'user', buyingRules.patch],
  ['POST', '/api/me/phone/request', 'user', phone.request],
  ['POST', '/api/me/phone/verify', 'user', phone.verify],
  ['GET', '/api/events/:id/my-feedback', 'user', feedback.mine],
  ['POST', '/api/events/:id/feedback', 'user', feedback.give],
  ['GET', '/api/events/:id/feedback', 'user', feedback.results],
  ['PATCH', '/api/events/:id/feedback', 'user', feedback.setting],
  ['GET', '/api/events/:id/forgot-out', 'user', officeRoutes.forgotOut],
  ['POST', '/api/events/:id/forgot-out/close', 'user', officeRoutes.closeOut],
  ['GET', '/api/events/:id/messages/audiences', 'user', messages.listAudiences],
  ['GET', '/api/events/:id/messages', 'user', messages.listMessages],
  ['POST', '/api/events/:id/messages', 'user', messages.sendMessage],
  ['POST', '/api/events/:id/messages/mute', 'user', messages.muteMessages],
  ['GET', '/api/events/:id/messages/:messageId/share', 'user', messages.shareList],
  ['GET', '/api/events/:id/incidents', 'user', officeRoutes.listIncidents],
  ['GET', '/api/events/:id/incidents.csv', 'user', officeRoutes.incidentsCsv],
  ['POST', '/api/events/:id/incidents', 'user', officeRoutes.createIncident],
  ['POST', '/api/events/:id/incidents/:incidentId/resolve', 'user', officeRoutes.resolveIncident],
  ['GET', '/api/events/:id/members', 'user', officeRoutes.listMembers],
  ['POST', '/api/events/:id/members', 'user', officeRoutes.addMember],
  ['POST', '/api/events/:id/members/:memberId/remove', 'user', officeRoutes.removeMember],
  ['GET', '/api/events/:id/attendance', 'user', attendance.attendance],
  ['GET', '/api/events/:id/attendance.csv', 'user', attendance.attendanceCsv],
  ['POST', '/api/events/:id/visitors', 'user', guests.addVisitor],
  ['GET', '/api/events/:id/checkin/settings', 'user', checkin.getSettings],
  ['PATCH', '/api/events/:id/checkin/settings', 'user', checkin.patchSettings],
  ['GET', '/api/events/:id/checkin/code', 'user', checkin.roomCode],
  ['GET', '/api/events/:id/checkins', 'user', checkin.listCheckins],
  ['GET', '/api/events/:id/checkins/:checkinId/selfie', 'user', checkin.checkinSelfie],
  ['POST', '/api/checkin', 'user', checkin.checkIn],
  ['POST', '/api/checkin/out', 'user', checkin.checkOut],
  ['POST', '/api/checkin/consent', 'user', checkin.giveConsent],
  ['POST', '/api/checkin/consent/withdraw', 'user', checkin.withdrawConsent],
  ['GET', '/api/events/:id/performance', 'user', perfRoutes.performance],
  ['GET', '/api/events/:id/performance.csv', 'user', perfRoutes.performanceCsv],
  ['GET', '/api/me/notifications', 'user', notifications.list],
  ['POST', '/api/me/notifications/read', 'user', notifications.markRead],
  ['GET', '/api/me/notifications/prefs', 'user', notifications.getPrefs],
  ['PUT', '/api/me/notifications/prefs', 'user', notifications.setPrefs],
  ['GET', '/api/me/notifications/pending-push', 'user', notifications.pendingPush],
  ['GET', '/api/push/key', 'none', notifications.pushKey],
  ['POST', '/api/me/push/subscribe', 'user', notifications.subscribe],
  ['POST', '/api/me/push/unsubscribe', 'user', notifications.unsubscribe],
  ['POST', '/api/me/devices', 'user', notifications.registerDevice],
  ['POST', '/api/me/devices/remove', 'user', notifications.removeDevice],

  ['GET', '/api/wallet', 'user', wallet.wallet],
  ['POST', '/api/wallet/topup', 'user', wallet.topup],
  ['POST', '/api/wallet/pay-code', 'user', wallet.payCode],

  ['GET', '/api/vendors', 'user', vendors.listVendors],
  ['POST', '/api/vendors', 'user', vendors.createVendor],
  ['GET', '/api/vendors/:id', 'user', vendors.getVendor],
  ['PATCH', '/api/vendors/:id', 'user', vendors.patchVendor],
  ['POST', '/api/vendors/:id/till-key', 'user', vendors.rotateTillKey],
  ['POST', '/api/vendors/:id/refunds', 'user', vendors.refund],
  ['POST', '/api/vendors/:id/payout', 'user', vendors.payout],

  ['GET', '/api/till/info', 'none', till.tillInfo],
  ['POST', '/api/till/charge', 'none', till.tillCharge],

  ['GET', '/api/public/vendors', 'none', vendors.publicVendors],
  ['GET', '/api/public/events', 'none', publicSale.listUpcoming],
  ['GET', '/api/public/events/:id/cover', 'none', cover.getCover],
  ['GET', '/api/public/events/:id', 'none', publicSale.getEvent],
  ['GET', '/api/public/events/:id/calendar.ics', 'none', waitlist.calendar],
  ['GET', '/api/public/events/:id/waitlist', 'user', waitlist.mine],
  ['POST', '/api/public/events/:id/waitlist', 'user', waitlist.join],
  ['DELETE', '/api/public/events/:id/waitlist', 'user', waitlist.leave],
  ['GET', '/api/events/:id/waitlist', 'user', waitlist.summary],
  ['POST', '/api/public/events/:id/buy', 'user', publicSale.buy],
  ['POST', '/api/public/events/:id/checkout', 'user', orders.checkout],
  ['POST', '/api/public/events/:id/quote', 'none', discounts.quoteRoute],
  ['GET', '/api/me/mfa', 'user', mfa.status],
  ['POST', '/api/me/mfa/setup', 'user', mfa.setup],
  ['POST', '/api/me/mfa/enable', 'user', mfa.enable],
  ['POST', '/api/me/mfa/verify', 'user', mfa.verify],
  ['POST', '/api/me/mfa/disable', 'user', mfa.disable],
  ['GET', '/api/me/api-keys', 'user', apikeys.listKeys],
  ['POST', '/api/me/api-keys', 'user', apikeys.createKey],
  ['POST', '/api/me/api-keys/:id/revoke', 'user', apikeys.revokeKey],
  ['GET', '/api/me/webhook-endpoints', 'user', apikeys.listEndpoints],
  ['POST', '/api/me/webhook-endpoints', 'user', apikeys.createEndpoint],
  ['POST', '/api/me/webhook-endpoints/:id/revoke', 'user', apikeys.revokeEndpoint],
  // The public API. Authenticated by API key, not by cookie.
  ['GET', '/api/v1/ping', 'apikey', v1.ping],
  ['GET', '/api/v1/events', 'apikey', v1.listEvents],
  ['POST', '/api/v1/events', 'apikey', v1.createEvent],
  ['GET', '/api/v1/events/:id', 'apikey', v1.getEvent],
  ['GET', '/api/v1/events/:id/attendees', 'apikey', v1.attendees],
  ['GET', '/api/v1/events/:id/scans', 'apikey', v1.scans],
  ['GET', '/api/v1/events/:id/orders', 'apikey', v1.eventOrders],
  ['GET', '/api/v1/events/:id/finance', 'apikey', v1.finance],
  ['GET', '/api/v1/orders/:id', 'apikey', v1.getOrder],
  ['POST', '/api/me/passes/:id/transfer', 'user', transfers.transferPass],
  ['GET', '/api/me/passes/:id/resale', 'user', resale.passResale],
  ['POST', '/api/me/passes/:id/resale', 'user', resale.list],
  ['DELETE', '/api/me/resale/:id', 'user', resale.cancel],
  ['GET', '/api/me/resale', 'user', resale.mine],
  ['GET', '/api/public/events/:id/resale', 'none', resale.browse],
  ['POST', '/api/public/events/:id/resale/:lid/checkout', 'user', resale.checkout],
  ['GET', '/api/admin/resale-payouts', 'staff', resale.adminPayouts],
  ['POST', '/api/admin/resale-payouts/:id/paid', 'staff', resale.adminMarkPaid],
  ['GET', '/api/me/transfers', 'user', transfers.myTransfers],
  ['GET', '/api/events/:id/discounts', 'user', discounts.listDiscounts],
  ['POST', '/api/events/:id/discounts', 'user', discounts.createDiscount],
  ['POST', '/api/events/:id/discounts/:discountId/revoke', 'user', discounts.revokeDiscount],
  ['POST', '/api/webhooks/payments/:provider', 'none', orders.webhook],
  ['GET', '/api/payout-account', 'user', payout.getAccount],
  ['GET', '/api/payout-account/banks', 'user', payout.banks],
  ['POST', '/api/payout-account/resolve', 'user', payout.resolve],
  ['PUT', '/api/payout-account', 'user', payout.saveAccount],
  ['GET', '/api/orders/:id', 'user', orders.getOrder],
  ['POST', '/api/events/:id/orders/:orderId/refund', 'user', orders.refundOrder],
  ['GET', '/api/events/:id/finance', 'user', orders.finance],
  ['GET', '/api/events/:id/orders', 'user', orders.listOrders],

  // The team's support console. 'staff' means: on the STAFF_IDENTIFIERS list, signed in within 8 hours, otherwise "not found".
  ['GET', '/api/admin/me', 'staff', admin.adminMe],
  ['GET', '/api/admin/overview', 'staff', admin.overview],
  ['GET', '/api/admin/readiness', 'staff', admin.readinessReport],
  ['GET', '/api/admin/users', 'staff', admin.searchUsers],
  ['GET', '/api/admin/users/:id', 'staff', admin.getUser],
  ['PATCH', '/api/admin/users/:id', 'staff', admin.renameUser],
  ['GET', '/api/admin/users/:id/export', 'staff', admin.exportUser],
  ['POST', '/api/admin/users/:id/sign-out', 'staff', admin.signOutUser],
  ['POST', '/api/admin/users/:id/send-link', 'staff', admin.sendLink],
  ['POST', '/api/admin/users/:id/clear-limits', 'staff', admin.clearLimits],
  ['POST', '/api/admin/users/:id/suspend', 'staff', admin.suspendUser],
  ['POST', '/api/admin/users/:id/restore', 'staff', admin.restoreUser],
  ['POST', '/api/admin/users/:id/delete', 'staff', admin.deleteUser],
  ['POST', '/api/admin/passes/:id/revoke', 'staff', admin.revokePass],
  ['POST', '/api/admin/passes/:id/restore', 'staff', admin.restorePass],
  ['GET', '/api/admin/passes/:id/scans', 'staff', admin.passScans],
  ['POST', '/api/admin/invites/lookup', 'staff', admin.lookupInvite],
  ['POST', '/api/admin/invites/:id/revoke', 'staff', admin.revokeInvite],
  ['GET', '/api/admin/events', 'staff', admin.searchEvents],
  ['GET', '/api/admin/events/:id', 'staff', admin.getEvent],
  ['POST', '/api/admin/events/:id/listed', 'staff', admin.setListed],
  ['GET', '/api/admin/offices', 'staff', adminProducts.searchOffices],
  ['GET', '/api/admin/offices/:id', 'staff', adminProducts.getOffice],
  ['POST', '/api/admin/offices/:id/checkin', 'staff', adminProducts.setOfficeCheckin],
  ['POST', '/api/admin/offices/:id/checkins/:cid/clear', 'staff', adminProducts.clearOfficeCheckin],
  ['GET', '/api/admin/residences', 'staff', adminProducts.searchResidences],
  ['GET', '/api/admin/residences/:id', 'staff', adminProducts.getResidence],
  ['POST', '/api/admin/residences/:id/manager', 'staff', adminProducts.addResidenceManager],
  ['POST', '/api/admin/residences/:id/join', 'staff', adminProducts.setResidenceJoin],
  ['POST', '/api/admin/residences/:id/units/:uid/unlock', 'staff', adminProducts.unlockHouse],
  ['POST', '/api/admin/residences/:id/visits/:vid/cancel', 'staff', adminProducts.cancelVisit],
  ['POST', '/api/admin/residences/:id/staff/:sid/status', 'staff', adminProducts.setResidenceStaff],
  ['GET', '/api/admin/activity', 'staff', adminProducts.activityLog],
  ['GET', '/api/admin/audit', 'staff', admin.auditLog],
  ['GET', '/api/admin/team', 'staff', admin.listTeam],
  ['POST', '/api/admin/team', 'staff', admin.addSupport],
  ['GET', '/api/admin/users/:id/signin', 'staff', adminSupport.userSignin],
  ['GET', '/api/admin/users/:id/devices', 'staff', adminSupport.userDevices],
  ['POST', '/api/admin/users/:id/sessions/:rid/end', 'staff', adminSupport.endDevice],
  ['GET', '/api/admin/users/:id/notifications', 'staff', adminSupport.userNotifications],
  ['POST', '/api/admin/users/:id/notify-test', 'staff', adminSupport.notifyTest],
  ['GET', '/api/admin/users/:id/notes', 'staff', adminRequests.listNotes],
  ['POST', '/api/admin/users/:id/notes', 'staff', adminRequests.addNote],
  ['POST', '/api/admin/users/:id/notes/:nid/delete', 'staff', adminRequests.deleteNote],
  ['GET', '/api/admin/data-requests', 'staff', adminRequests.listRequests],
  ['POST', '/api/admin/data-requests', 'staff', adminRequests.createRequest],
  ['POST', '/api/admin/data-requests/:id/update', 'staff', adminRequests.updateRequest],
  ['GET', '/api/admin/orders', 'staff', adminOrders.searchOrders],
  ['GET', '/api/admin/orders/attention', 'staff', adminOrders.attention],
  ['GET', '/api/admin/orders/:id', 'staff', adminOrders.getOrder],
  ['GET', '/api/admin/errors', 'staff', adminSupport.errors],
  ['GET', '/api/admin/notice', 'staff', notice.getNotice],
  ['POST', '/api/admin/notice', 'staff', notice.setNotice],
  ['POST', '/api/admin/notice/clear', 'staff', notice.clearNotice],
  ['GET', '/api/admin/health', 'staff', adminSupport.health],
  ['POST', '/api/admin/health/test-email', 'staff', adminSupport.testEmail],
  ['POST', '/api/admin/team/:id/tier', 'staff', admin.setSupportTier],
  ['POST', '/api/admin/team/:id/remove', 'staff', admin.removeSupport]
];

const isConfigured = (env) => !!env.SECRET_PEPPER && env.SECRET_PEPPER.length >= 32;

function match(pattern, path) {
  const a = pattern.split('/');
  const b = path.split('/');
  if (a.length !== b.length) return null;
  const params = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(':')) {
      if (!b[i]) return null;
      params[a[i].slice(1)] = decodeURIComponent(b[i]);
    } else if (a[i] !== b[i]) return null;
  }
  return params;
}

async function handleApi(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : url.pathname;

  // Everything under /api/admin answers "not found" to anyone who is not signed-in staff, whatever they ask for.
  const staff = path === '/api/admin' || path.startsWith('/api/admin/') ? await requireStaff(env, request) : null;

  let found = null;
  let pathExists = false;
  for (const [method, pattern, authLevel, fn] of ROUTES) {
    const params = match(pattern, path);
    if (!params) continue;
    pathExists = true;
    if (method === request.method) {
      found = { params, authLevel, fn, pattern };
      break;
    }
  }
  if (!found) throw pathExists ? new HttpError(405, 'method_not_allowed', 'Method not allowed.') : new HttpError(404, 'not_found', 'Not found.');
  if (paymentsOff(env) && PAYMENT_API.test(path)) throw new HttpError(404, 'payments_unavailable', 'Payments are not available yet.');

  checkOrigin(request);
  if (path !== '/api/config' && !isConfigured(env)) {
    throw new HttpError(
      503,
      'not_configured',
      'The server is missing its SECRET_PEPPER secret (at least 32 characters). See the README, "Set the secret".'
    );
  }

  let user = null;
  if (found.authLevel === 'user') {
    user = await currentUser(env, request);
    if (!user) throw new HttpError(401, 'unauthorised', 'Sign in to continue.');
  }
  if (found.authLevel === 'staff') { enforceTier(staff, request.method, path); user = staff; }
  let key = null;
  // API keys are for programs, not browsers: no cookies, and cross-site checks do not apply (there is no ambient credential to abuse).
  if (found.authLevel === 'apikey') ({ key, user } = await authenticateKey(env, request));
  // Every successful change in Residence or Events is written to the activity log, whoever made it and however it was made.
  const product = productOf(request.method, found.pattern);
  const body = product ? await readBodyForLog(request) : null;
  const res = await found.fn({ request, env, url, params: found.params, user, key, ctx });
  if (product && res.status < 400) await recordActivity(env, { product, method: request.method, pattern: found.pattern, params: found.params, user, status: res.status, body, response: res });
  return res;
}

// Remove expired rows. Runs from the daily cron trigger in wrangler.jsonc.
export async function purge(env) {
  const now = nowSec();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM otps WHERE expires_at < ?1').bind(now - 86400),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?1').bind(now),
    env.DB.prepare('DELETE FROM app_logins WHERE expires_at < ?1').bind(now - 86400),
    env.DB.prepare('DELETE FROM rate_events WHERE at < ?1').bind(now - 86400),
    // Storage limitation: drop a selfie a month after it was last set unless its owner still needs it
    // (an active pass at an office, or at an event that is undated or recent).
    env.DB.prepare(
      `DELETE FROM user_photos WHERE updated_at < ?1 AND user_id NOT IN (
         SELECT p.user_id FROM passes p JOIN events e ON e.id = p.event_id
         WHERE p.status = 'active' AND (e.kind = 'workplace' OR e.starts_at IS NULL OR e.starts_at > ?2))`
    ).bind(now - 30 * 86400, now - 7 * 86400),
    ...checkin.clearOldSelfies(env, now),
    env.DB.prepare('DELETE FROM activity_log WHERE at < ?1').bind(now - 400 * 86400),
    env.DB.prepare('DELETE FROM notifications WHERE created_at < ?1').bind(now - 60 * 86400),
    // Tap In Residence: finished visits and the gate's record are erased after their retention periods; an ended visit never keeps its word.
    env.DB.prepare("DELETE FROM visits WHERE status != 'active' AND COALESCE(ended_at, used_at, created_at) < ?1").bind(now - VISIT_KEEP_DAYS * 86400),
    env.DB.prepare('DELETE FROM gate_events WHERE at < ?1').bind(now - ENTRY_LOG_KEEP_DAYS * 86400),
    // Tap In Residence: join requests are erased a month after they were decided (or, if nobody answered, made).
    env.DB.prepare("DELETE FROM estate_join_requests WHERE COALESCE(decided_at, created_at) < ?1").bind(now - JOIN_REQUEST_KEEP_DAYS * 86400),
    // Tap In Residence: notices are erased when they expire, or after a year.
    env.DB.prepare('DELETE FROM estate_charges WHERE due_at < ?1 AND NOT EXISTS (SELECT 1 FROM estate_charge_items i WHERE i.charge_id = estate_charges.id AND i.status = \'due\')').bind(now - CHARGE_KEEP_DAYS * 86400),
    env.DB.prepare('DELETE FROM amenity_bookings WHERE ends_at < ?1').bind(now - 60 * 86400),
    env.DB.prepare("DELETE FROM estate_parcels WHERE status = 'collected' AND collected_at < ?1").bind(now - PARCEL_KEEP_DAYS * 86400),
    env.DB.prepare("DELETE FROM estate_reports WHERE status = 'resolved' AND resolved_at < ?1").bind(now - REPORT_KEEP_DAYS * 86400),
    env.DB.prepare('DELETE FROM estate_notices WHERE (expires_at IS NOT NULL AND expires_at < ?1) OR created_at < ?2').bind(now, now - NOTICE_KEEP_DAYS * 86400),
    // Tap In Residence: messages to the gate are erased after CHAT_KEEP_DAYS, and threads left empty with them.
    ...chatCleanup(env, now, CHAT_KEEP_DAYS),
    env.DB.prepare('DELETE FROM gate_requests WHERE created_at < ?1').bind(now - REQUEST_KEEP_DAYS * 86400),
    // Tap In Residence: a removed resident is erased after a month.
    env.DB.prepare("DELETE FROM estate_residents WHERE status = 'removed' AND removed_at < ?1").bind(now - REMOVED_RESIDENT_KEEP_DAYS * 86400)
  ]);
}

// Run something after the answer has gone, when the platform lets us; otherwise just start it.
const later = (ctx, p) => { if (ctx && ctx.waitUntil) ctx.waitUntil(p); };

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/') && url.pathname !== '/api') {
      if (isApkPath(url.pathname)) return serveApk(request, env);   // the Android apps, on every host
      const hop = routeByHost(request, env, url);
      if (hop) return withBrandMeta(request, env, await hop);
      // With payments off the vendor and till pages answer like any missing page.
      if (paymentsOff(env) && PAYMENT_PAGES.test(url.pathname)) return env.ASSETS.fetch(new Request(new URL('/__payments_off__', url), request));
      if (url.pathname === '/e/' || url.pathname === '/e/index.html') return publicSale.salePageHtml(request, env);
      return withBrandMeta(request, env, await env.ASSETS.fetch(request));
    }
    try {
      return await handleApi(request, env, ctx);
    } catch (err) {
      if (err instanceof HttpError) {
        if (err.status >= 500) later(ctx, recordError(env, request, err, err.status));
        return json({ error: { code: err.code, message: err.message, ...(err.extra || {}) } }, err.status);
      }
      console.error('Unhandled error', err && err.stack ? err.stack : err);
      later(ctx, recordError(env, request, err, 500));
      return json({ error: { code: 'server_error', message: 'Something went wrong on our side. Try again.' } }, 500);
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(flushWebhooks(env, { limit: 100 })); // every run: send webhooks that are due
    ctx.waitUntil(remindEvents(env, ctx)); // every run: event reminders that are due (each is sent once)
    ctx.waitUntil(remindAbsences(env, ctx)); // every run: offices that asked to hear who has not arrived
    ctx.waitUntil(svc.remindCharges(env, ctx)); // every run: service charges due soon or overdue
    ctx.waitUntil(askFeedback(env, ctx)); // every run: ask people who came how the event was
    ctx.waitUntil(remindExits(env, ctx)); // every run: offices that asked to hear who forgot to scan out
    ctx.waitUntil(endExpiredVisits(env)); // every run: visits whose window has passed give their words back and lose the sealed copy
    if (event.cron !== '*/15 * * * *') { ctx.waitUntil(purge(env)); ctx.waitUntil(adminRequests.purgeRequests(env).catch(() => {})); ctx.waitUntil(purgeErrors(env).catch(() => {})); ctx.waitUntil(remindExpiring(env, ctx)); } // the daily run also clears expired rows
  }
};
