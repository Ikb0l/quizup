import { rpcAdminGetRankedConduct, rpcAdminLiftRankedRestriction } from './main/ranked-conduct-admin';
import { rpcAdminFairPlayList, rpcAdminFairPlayGet, rpcAdminFairPlayReview, rpcCronFairPlayScan } from './main/fair-play';
import { rpcGetRankedConduct, rpcMatchControl } from './main/ranked-conduct';
import { rpcAdminCategoryImpact, rpcAdminTournamentPreflight, rpcAdminBeginQuestionExport } from './main/admin-readiness';
import { rpcAdminQuestionWorkspace, rpcAdminQuestionImports } from './main/question-workspace';
import { rpcCategoryImage } from './main/category-images';
import { rpcQuestionImage } from './main/question-images';
import { rpcCommunityRead, rpcCommunityWrite, rpcAdminCommunityRead, rpcAdminCommunityWrite, rpcCronCommunityDispatch, rpcCommunityMedia, rpcAdminCommunityMedia } from './main/community';
import { rpcGetMatchResult } from './main/match-completion';
import { rpcGetTopicActivity } from './main/topic-activity';
import { rpcExportMyProgression, rpcGetProgressionCatalog, rpcGetMyProgression, rpcGetMyTopicProgression, rpcListMyAchievements, rpcListMyRewards, rpcGetProgressionReceipt, rpcListProgressionReceipts, rpcGetPlayerProgression, rpcUpdateProgressionProfile, rpcAckProgressionCelebrations } from './main/progression/rpc';
import { rpcAdminProgressionOverview, rpcAdminProgressionPlayer, rpcAdminProgressionSources, rpcAdminProgressionDraftSave, rpcAdminProgressionPreview, rpcAdminProgressionPublish, rpcAdminProgressionRetry, rpcAdminProgressionCorrect, rpcAdminProgressionReconcile } from './main/progression/admin';
import { rpcCronProgressionReconcile } from './main/progression/recovery';
import { beforeNativeChat, rpcListDirectChats, rpcGetDirectChat, rpcSendDirectMessage, rpcReadDirectChat, rpcMutateDirectMessage, rpcManageDirectChat, rpcDirectChatAlert } from './main/direct-chat';
import { rpcSearchDirectMessages, rpcDirectChatContext } from './main/direct-chat-reading';
import { rpcDirectChatStickers, rpcSetDirectMessageReaction } from './main/direct-chat-expressions';
import { rpcGetReportReasons, rpcGetMyReports, rpcSubmitReport } from './main/reports';
import { rpcAdminListReports, rpcAdminGetReport, rpcAdminReviewReport, rpcAdminListReportReasons, rpcAdminSaveReportReason } from './main/admin-reports';
import { checkRateLimit, checkRateLimitByKey } from './rate-limiter';
import { rpcGetMatchArchive, rpcGetMatchReview } from './main/match-history';
import {
  createLeaderboards,
  rpcCronCommunityOnlineDetector,
  rpcCronNotificationCampaignDispatch,
  rpcCronNotificationCleanup,
  rpcCronTournamentNoshowCheck,
  rpcCronTournamentReminders,
  rpcCronTournamentStatusSync,
  rpcCronTournamentQualificationDispatch,
} from './main/cron';
import { getCategoriesFromDb } from './main/config';
import { rpcAbandonMatchStartup, rpcGetCategories, rpcGetCategoryMmr, rpcGetDetailedProfile, rpcGetLeaderboard, rpcGetMatchHistory, rpcGetOnlineStats, rpcGetProfile, rpcGetQuestionStats, rpcGetQuestions, rpcHealthCheck, rpcOnlinePing, rpcServerStatus, rpcStartBotMatch, rpcStartPracticeMatch } from './main/rpc-core';
import { afterAuthenticateCustom, beforeAuthenticateCustom, rpcTelegramAuth } from './main/auth-telegram';
import { beforeNativeIdentityMutation, beforeNativeStorageMutation } from './main/auth-identity';
import { rpcAcceptFriendRequest, rpcChallengeFriend, rpcGetFriendActivity, rpcGetFriendRequests, rpcGetFriends, rpcRejectFriendRequest, rpcRemoveFriend, rpcSearchUsers, rpcSendFriendRequest } from './main/friends';
import { rpcGetPlayerProfile } from './main/player-profile';
import { rpcGetPlayerFollows, rpcListPlayerFollows, rpcSetPlayerFollow } from './main/player-follows';
import { rpcUpdateProfile, rpcGetProfileEditor, rpcGetProfileMedia } from './main/profile';
import { rpcGetTopicFollows, rpcSetTopicFollow } from './main/topic-follows';
import { rpcAdminAuthenticate, rpcAdminBanUser, rpcAdminBulkDeleteQuestions, rpcAdminBulkImportQuestions, rpcAdminContinueRankedReset, rpcAdminCreateCategory, rpcAdminCreateQuestion, rpcAdminDeleteCategory, rpcAdminDeleteQuestion, rpcAdminDeleteSavedView, rpcAdminExportQuestions, rpcAdminGetActivityChart, rpcAdminGetDashboardSnapshot, rpcAdminGetDashboardStats, rpcAdminGetJobsSnapshot, rpcAdminGetMatch, rpcAdminGetPreferences, rpcAdminGetQuestion, rpcAdminGetRankedResetStatus, rpcAdminGetUser, rpcAdminListCategories, rpcAdminListMatches, rpcAdminListQuestions, rpcAdminListUsers, rpcAdminRefreshQuestionCache, rpcAdminRepairUserMmrProjection, rpcAdminRepairUserTopicMmrProjection, rpcAdminReorderCategories, rpcAdminStartRankedReset, rpcAdminToggleQuestion, rpcAdminUnbanUser, rpcAdminUpdateCategory, rpcAdminUpdatePreferences, rpcAdminUpdateQuestion, rpcAdminUpdateUserMmr, rpcAdminUpdateUserTopicMmr, rpcAdminUpsertSavedView, rpcAdminVerifySession } from './main/admin';
import { rpcAdminApproveAiQuestion, rpcAdminControlAiSchedule, rpcAdminCreateAiProviderProfile, rpcAdminCreateAiSourcePack, rpcAdminDeleteAiCategoryOverride, rpcAdminDeleteAiProviderProfile, rpcAdminDeleteAiSourcePack, rpcAdminGenerateAiQuestions, rpcAdminGetAiGenerationJob, rpcAdminGetAiSettings, rpcAdminListAiGenerationJobs, rpcAdminListAiProviderProfiles, rpcAdminListAiReviewQueue, rpcAdminListAiSourcePacks, rpcAdminRejectAiQuestion, rpcAdminRetryAiQuestion, rpcAdminSetAiProviderCredential, rpcAdminToggleAiKillSwitch, rpcAdminUpdateAiProviderProfile, rpcAdminUpdateAiSettings, rpcAdminUpdateAiSourcePack, rpcAdminUpsertAiCategoryOverride, rpcCronAiGenerationJobs } from './main/ai-questions';
import { rpcAdminCreateRankTier, rpcAdminDeleteRankTier, rpcAdminListRankTiers, rpcAdminUpdateRankTier, rpcGetRankTiers } from './main/rank-tiers';
import { rpcAdminPublishHome, rpcAdminCreateBanner, rpcAdminDeleteBanner, rpcAdminGetHomeControlSnapshot, rpcAdminListBanners, rpcAdminListFeaturedItems, rpcAdminListHomeSections, rpcAdminSetFeaturedItems, rpcAdminUpdateBanner, rpcAdminUpdateHomeSections, rpcGetHomeConfig } from './main/home-page';
import { rpcAnnouncementsRead, rpcAnnouncementsInteract, rpcAdminAnnouncementsRead, rpcAdminAnnouncementsWrite, rpcAnnouncementMedia } from './main/announcements';
import { rpcAdminPreviewCompetitionRemoval, rpcAdminRemoveCompetition, rpcAdminGetCompetitionRemovalReceipt } from './main/competition-removal';
import { rpcAdminGetAuditLog, rpcAdminListAuditLogs, rpcAdminListBans } from './main/audit-logs';
import { rpcAdminUpdateGameSettings, rpcGetGameSettings } from './main/game-settings';
import { rpcTelegramWebLogin, rpcValidateReferralCode, rpcWebLogin, rpcWebLogout, rpcWebRegister, rpcGetMyReferralCode, rpcAdminCreateReferralCode, rpcAdminListReferralCodes, rpcAdminToggleReferralCode, rpcAdminGetReferralCodeUsage } from './main/web-auth';
import { beforeMatchmakerAdd, onMatchmakerMatched } from './main/matchmaker';
import { rpcBeginMatchmaking, rpcCancelMatchmaking, rpcGetMatchmakingStatus } from './main/matchmaking-search';
import { matchInit, matchJoinAttempt, matchJoin, matchLeave, matchLoop, matchTerminate, matchSignal } from './main/match-handlers';
import { refreshQuestionCache } from './main/match-helpers';
import { assertApplicationSchema } from './main/schema-readiness';
import { ensureRuntimeControlDefaults } from './main/runtime-control-defaults';
import { rpcAdminCreateSeason, rpcAdminEndSeason, rpcAdminListSeasons, rpcGetCurrentSeason, rpcGetSeasonLeaderboard } from './features/seasons';
import * as seasonV2 from './features/seasons';
import { rpcGetSeasonMatchResultV2 } from './main/season-match-integration';
import { rpcAdminSeasonDependencyImpactV2 } from './main/season-dependencies';
import { rpcAdminCancelTournament, rpcAdminDisqualifyParticipant, rpcAdminForfeitParticipant, rpcAdminPauseTournament, rpcAdminRepairTournamentBestOf, rpcAdminResumeTournament, rpcAdminUpdateParticipantSeed, rpcAdminUpdateTournament, rpcAdminCreateTournament, rpcAdminDeleteTournament, rpcAdminStartTournament, rpcAdminShuffleTournamentSeeds, rpcAdminGetTournamentProgressSnapshot, rpcAdminRecoverTournamentProgress, rpcGetMyTournaments, rpcGetTournamentDetails, rpcGetTournaments, rpcRegisterForTournament, rpcWithdrawFromTournament, rpcWithdrawFromWaitlist } from './features/tournaments';
import { rpcReportTournamentMatchResult, rpcStartTournamentMatch } from './features/tournament-matches';
import { rpcAdminTournamentQualification, rpcAdminReplayTournamentTiebreak } from './features/tournaments';
import { rpcAdminTournamentInvitations, rpcRespondTournamentInvitation } from './features/tournament-invitations';
import { rpcAdminTournamentOperations, rpcAdminPreviewTournamentOperations, rpcAdminMutateTournamentOperations, rpcGetTournamentOperations, rpcTournamentOperationsAction } from './features/tournament-operations';
import { rpcGetSpectatorMatches } from './features/spectator';
import { rpcCheckActiveTournamentMatch, rpcGetCurrentTournamentAction, rpcTournamentReadyCheck } from './features/tournament-experience';
import { rpcTelegramPreferences } from './main/telegram-preferences';
import { rpcGetNotificationPreferences, rpcGetNotifications, rpcMarkNotificationRead, rpcRegisterPushToken, rpcUpdateNotificationPreferences } from './features/notifications';
import { rpcAdminGetAnalyticsDashboard, rpcAdminGetQuestionAnalytics, rpcAdminGetRetentionCohorts, rpcAdminGetTournamentAnalytics, rpcAdminGetUserEngagement } from './features/analytics';
import { rpcGetDonationAvailability, rpcAdminGetDonationStats, rpcConfirmDonation, rpcGetDonorLeaderboard, rpcInitiateDonation } from './features/donations';
import { rpcConfirmStarsPayment, rpcCreateStarsInvoice } from './features/telegram-stars';
import { rpcAcceptChallenge, rpcDeclineChallenge } from './features/challenges';
import { rpcSavedChallenges } from './features/saved-challenges';
import { rpcRunSavedChallengeCron } from './features/saved-challenge-delivery';
import { rpcBlockUser, rpcGetBlockedUsers, rpcUnblockUser } from './features/block';
import { setTelegramBotToken } from './main/constants';

function getGlobalScope(): {[key: string]: any} {
  if (typeof globalThis !== 'undefined') {
    return globalThis as {[key: string]: any};
  }
  return Function('return this')() as {[key: string]: any};
}

function exposeGlobals(entries: {[key: string]: any}): void {
  var scope = getGlobalScope();
  for (var key in entries) {
    if (Object.prototype.hasOwnProperty.call(entries, key)) {
      scope[key] = entries[key];
    }
  }
}

// INITIALIZATION - Must be at the end, after all functions are defined
// ============================================================================

// Named rate-limited RPC wrappers (Nakama requires named functions, not inline literals)
function rpcSearchUsersRateLimited(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  checkRateLimit(ctx, logger, nk, 'search_users');
  return rpcSearchUsers(ctx, logger, nk, payload);
}

function rpcSendFriendRequestRateLimited(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  checkRateLimit(ctx, logger, nk, 'send_friend_request');
  return rpcSendFriendRequest(ctx, logger, nk, payload);
}

function rpcChallengeFriendRateLimited(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  checkRateLimit(ctx, logger, nk, 'challenge_friend');
  return rpcChallengeFriend(ctx, logger, nk, payload);
}

function rpcSetPlayerFollowRateLimited(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  checkRateLimit(ctx, logger, nk, 'set_player_follow');
  return rpcSetPlayerFollow(ctx, logger, nk, payload);
}

function rpcBlockUserRateLimited(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  checkRateLimit(ctx, logger, nk, 'block_user');
  return rpcBlockUser(ctx, logger, nk, payload);
}

function rpcRegisterForTournamentRateLimited(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  checkRateLimit(ctx, logger, nk, 'register_for_tournament');
  return rpcRegisterForTournament(ctx, logger, nk, payload);
}

function getStartTournamentMatchRateKey(
  payload: string
): string {
  if (!payload) {
    return 'match_unknown';
  }

  try {
    var request = JSON.parse(payload || '{}');
    var matchId = typeof request.matchId === 'string' ? request.matchId.trim() : '';
    if (matchId) {
      return 'match_' + matchId;
    }
  } catch {
    // Ignore malformed payloads here; handler will validate and return canonical errors.
  }

  return 'match_unknown';
}

function rpcStartTournamentMatchRateLimited(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  var rateKey = getStartTournamentMatchRateKey(payload);
  checkRateLimitByKey(ctx, logger, nk, 'start_tournament_match', rateKey);
  return rpcStartTournamentMatch(ctx, logger, nk, payload);
}

function rpcCreateStarsInvoiceRateLimited(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  checkRateLimit(ctx, logger, nk, 'create_stars_invoice');
  return rpcCreateStarsInvoice(ctx, logger, nk, payload);
}

function rpcConfirmStarsPaymentRateLimited(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  checkRateLimit(ctx, logger, nk, 'confirm_stars_payment');
  return rpcConfirmStarsPayment(ctx, logger, nk, payload);
}

// ============================================================================

export const InitModule: nkruntime.InitModule = function(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  initializer: nkruntime.Initializer
) {
  logger.info('Beneficial Knowledge server starting...');
  assertApplicationSchema(nk);
  ensureRuntimeControlDefaults(nk);
  var botToken = String(ctx.env['TELEGRAM_BOT_TOKEN'] || '');
  setTelegramBotToken(botToken);
  if (!botToken) {
    logger.warn(
      'TELEGRAM_BOT_TOKEN is not set. Telegram push notifications will be disabled. ' +
      'Set TELEGRAM_BOT_TOKEN environment variable or add telegram_bot_token to game_config.'
    );
  }

  exposeGlobals({
    rpcSavedChallenges, rpcRunSavedChallengeCron,
    rpcCategoryImage, rpcQuestionImage, rpcCommunityRead, rpcCommunityWrite, rpcAdminCommunityRead, rpcAdminCommunityWrite, rpcCronCommunityDispatch, rpcCommunityMedia, rpcAdminCommunityMedia,
    rpcExportMyProgression: rpcExportMyProgression,
    rpcGetProgressionCatalog: rpcGetProgressionCatalog,
    rpcGetMyProgression: rpcGetMyProgression,
    rpcGetMyTopicProgression: rpcGetMyTopicProgression,
    rpcListMyAchievements: rpcListMyAchievements,
    rpcListMyRewards: rpcListMyRewards,
    rpcGetProgressionReceipt: rpcGetProgressionReceipt,
    rpcListProgressionReceipts: rpcListProgressionReceipts,
    rpcGetPlayerProgression: rpcGetPlayerProgression,
    rpcUpdateProgressionProfile: rpcUpdateProgressionProfile,
    rpcAckProgressionCelebrations: rpcAckProgressionCelebrations,
    rpcAdminProgressionOverview: rpcAdminProgressionOverview,
    rpcAdminProgressionPlayer: rpcAdminProgressionPlayer,
    rpcAdminProgressionSources: rpcAdminProgressionSources,
    rpcAdminProgressionDraftSave: rpcAdminProgressionDraftSave,
    rpcAdminProgressionPreview: rpcAdminProgressionPreview,
    rpcAdminProgressionPublish: rpcAdminProgressionPublish,
    rpcAdminProgressionRetry: rpcAdminProgressionRetry,
    rpcAdminProgressionCorrect: rpcAdminProgressionCorrect,
    rpcAdminProgressionReconcile: rpcAdminProgressionReconcile,
    rpcCronProgressionReconcile: rpcCronProgressionReconcile,
    beforeMatchmakerAdd: beforeMatchmakerAdd,
    beforeNativeChat: beforeNativeChat,
    rpcListDirectChats: rpcListDirectChats,
    rpcGetDirectChat: rpcGetDirectChat,
    rpcSendDirectMessage: rpcSendDirectMessage,
    rpcReadDirectChat: rpcReadDirectChat,
    rpcMutateDirectMessage: rpcMutateDirectMessage,
    rpcManageDirectChat: rpcManageDirectChat,
    rpcDirectChatAlert: rpcDirectChatAlert,
    afterAuthenticateCustom: afterAuthenticateCustom,
    beforeAuthenticateCustom: beforeAuthenticateCustom,
    beforeNativeIdentityMutation: beforeNativeIdentityMutation,
    beforeNativeStorageMutation: beforeNativeStorageMutation,
    matchInit: matchInit,
    matchJoin: matchJoin,
    matchJoinAttempt: matchJoinAttempt,
    matchLeave: matchLeave,
    matchLoop: matchLoop,
    matchSignal: matchSignal,
    matchTerminate: matchTerminate,
    onMatchmakerMatched: onMatchmakerMatched,
    rpcAcceptChallenge: rpcAcceptChallenge,
    rpcAcceptFriendRequest: rpcAcceptFriendRequest,
    rpcAdminAuthenticate: rpcAdminAuthenticate,
    rpcAdminApproveAiQuestion: rpcAdminApproveAiQuestion,
    rpcAdminBanUser: rpcAdminBanUser,
    rpcAdminBulkDeleteQuestions: rpcAdminBulkDeleteQuestions,
    rpcAdminBulkImportQuestions: rpcAdminBulkImportQuestions,
    rpcAdminCancelTournament: rpcAdminCancelTournament,
    rpcAdminCreateAiProviderProfile: rpcAdminCreateAiProviderProfile,
    rpcAdminCreateAiSourcePack: rpcAdminCreateAiSourcePack,
    rpcAdminCreateBanner: rpcAdminCreateBanner,
    rpcAdminCreateCategory: rpcAdminCreateCategory,
    rpcAdminCreateRankTier: rpcAdminCreateRankTier,
    rpcAdminCreateReferralCode: rpcAdminCreateReferralCode,
    rpcAdminCreateSeason: rpcAdminCreateSeason,
    rpcAdminCreateTournament: rpcAdminCreateTournament,
    rpcAdminDeleteAiCategoryOverride: rpcAdminDeleteAiCategoryOverride,
    rpcAdminDeleteAiProviderProfile: rpcAdminDeleteAiProviderProfile,
    rpcAdminDeleteAiSourcePack: rpcAdminDeleteAiSourcePack,
    rpcAdminDeleteBanner: rpcAdminDeleteBanner,
    rpcAdminDeleteCategory: rpcAdminDeleteCategory,
    rpcAdminDeleteQuestion: rpcAdminDeleteQuestion,
    rpcAdminDeleteRankTier: rpcAdminDeleteRankTier,
    rpcAdminDeleteTournament: rpcAdminDeleteTournament,
    rpcAdminDisqualifyParticipant: rpcAdminDisqualifyParticipant,
    rpcAdminEndSeason: rpcAdminEndSeason,
    rpcAdminExportQuestions: rpcAdminExportQuestions,
    rpcAdminForfeitParticipant: rpcAdminForfeitParticipant,
    rpcAdminGenerateAiQuestions: rpcAdminGenerateAiQuestions,
    rpcAdminGetActivityChart: rpcAdminGetActivityChart,
    rpcAdminGetAiGenerationJob: rpcAdminGetAiGenerationJob,
    rpcAdminGetAiSettings: rpcAdminGetAiSettings,
    rpcAdminGetAnalyticsDashboard: rpcAdminGetAnalyticsDashboard,
    rpcAdminGetAuditLog: rpcAdminGetAuditLog,
    rpcAdminGetDashboardStats: rpcAdminGetDashboardStats,
    rpcAdminGetDonationStats: rpcAdminGetDonationStats,
    rpcAdminGetMatch: rpcAdminGetMatch,
    rpcAdminGetQuestion: rpcAdminGetQuestion,
    rpcAdminGetQuestionAnalytics: rpcAdminGetQuestionAnalytics,
    rpcAdminGetReferralCodeUsage: rpcAdminGetReferralCodeUsage,
    rpcAdminGetRetentionCohorts: rpcAdminGetRetentionCohorts,
    rpcAdminGetTournamentAnalytics: rpcAdminGetTournamentAnalytics,
    rpcAdminGetUser: rpcAdminGetUser,
    rpcAdminGetUserEngagement: rpcAdminGetUserEngagement,
    rpcAdminListAiGenerationJobs: rpcAdminListAiGenerationJobs,
    rpcAdminListAiProviderProfiles: rpcAdminListAiProviderProfiles,
    rpcAdminListAiReviewQueue: rpcAdminListAiReviewQueue,
    rpcAdminListAiSourcePacks: rpcAdminListAiSourcePacks,
    rpcAdminListAuditLogs: rpcAdminListAuditLogs,
    rpcAdminListBanners: rpcAdminListBanners,
    rpcAdminListBans: rpcAdminListBans,
    rpcAdminListCategories: rpcAdminListCategories,
    rpcAdminListFeaturedItems: rpcAdminListFeaturedItems,
    rpcAdminListHomeSections: rpcAdminListHomeSections,
    rpcAdminListMatches: rpcAdminListMatches,
    rpcAdminListQuestions: rpcAdminListQuestions,
    rpcAdminListRankTiers: rpcAdminListRankTiers,
    rpcAdminListReferralCodes: rpcAdminListReferralCodes,
    rpcAdminListSeasons: rpcAdminListSeasons,
    rpcAdminListUsers: rpcAdminListUsers,
    rpcAdminPauseTournament: rpcAdminPauseTournament,
    rpcAdminRefreshQuestionCache: rpcAdminRefreshQuestionCache,
    rpcAdminReorderCategories: rpcAdminReorderCategories,
    rpcAdminResumeTournament: rpcAdminResumeTournament,
    rpcAdminSetFeaturedItems: rpcAdminSetFeaturedItems,
    rpcAdminSetAiProviderCredential: rpcAdminSetAiProviderCredential,
    rpcAdminShuffleTournamentSeeds: rpcAdminShuffleTournamentSeeds,
    rpcAdminStartTournament: rpcAdminStartTournament,
    rpcAdminToggleAiKillSwitch: rpcAdminToggleAiKillSwitch,
    rpcAdminToggleReferralCode: rpcAdminToggleReferralCode,
    rpcAdminToggleQuestion: rpcAdminToggleQuestion,
    rpcAdminUnbanUser: rpcAdminUnbanUser,
    rpcAdminUpdateAiProviderProfile: rpcAdminUpdateAiProviderProfile,
    rpcAdminUpdateAiSettings: rpcAdminUpdateAiSettings,
    rpcAdminUpdateAiSourcePack: rpcAdminUpdateAiSourcePack,
    rpcAdminUpdateBanner: rpcAdminUpdateBanner,
    rpcAdminUpsertAiCategoryOverride: rpcAdminUpsertAiCategoryOverride,
    rpcAdminUpdateCategory: rpcAdminUpdateCategory,
    rpcAdminUpdateGameSettings: rpcAdminUpdateGameSettings,
    rpcAdminUpdateHomeSections: rpcAdminUpdateHomeSections,
    rpcAdminUpdateParticipantSeed: rpcAdminUpdateParticipantSeed,
    rpcAdminUpdateQuestion: rpcAdminUpdateQuestion,
    rpcAdminUpdateRankTier: rpcAdminUpdateRankTier,
    rpcAdminUpdateTournament: rpcAdminUpdateTournament,
    rpcAdminUpdateUserMmr: rpcAdminUpdateUserMmr,
    rpcAdminUpdateUserTopicMmr: rpcAdminUpdateUserTopicMmr,
    rpcAdminRepairUserMmrProjection: rpcAdminRepairUserMmrProjection,
    rpcAdminRepairUserTopicMmrProjection: rpcAdminRepairUserTopicMmrProjection,
    rpcAdminVerifySession: rpcAdminVerifySession,
    rpcAdminRejectAiQuestion: rpcAdminRejectAiQuestion,
    rpcAdminRetryAiQuestion: rpcAdminRetryAiQuestion,
    rpcBlockUser: rpcBlockUser,
    rpcCheckActiveTournamentMatch: rpcCheckActiveTournamentMatch,
    rpcConfirmDonation: rpcConfirmDonation,
    rpcConfirmStarsPayment: rpcConfirmStarsPayment,
    rpcCreateStarsInvoice: rpcCreateStarsInvoice,
    rpcCronNotificationCleanup: rpcCronNotificationCleanup,
    rpcCronAiGenerationJobs: rpcCronAiGenerationJobs,
    rpcCronTournamentNoshowCheck: rpcCronTournamentNoshowCheck,
    rpcCronTournamentReminders: rpcCronTournamentReminders,
    rpcCronTournamentStatusSync: rpcCronTournamentStatusSync,
    rpcCronTournamentQualificationDispatch: rpcCronTournamentQualificationDispatch,
    rpcDeclineChallenge: rpcDeclineChallenge,
    rpcGetBlockedUsers: rpcGetBlockedUsers,
    rpcGetCategories: rpcGetCategories,
    rpcGetTopicActivity: rpcGetTopicActivity,
    rpcGetTopicFollows: rpcGetTopicFollows,
    rpcSetTopicFollow: rpcSetTopicFollow,
    rpcGetCategoryMmr: rpcGetCategoryMmr,
    rpcGetCurrentSeason: rpcGetCurrentSeason,
    rpcGetDetailedProfile: rpcGetDetailedProfile,
    rpcGetDonorLeaderboard: rpcGetDonorLeaderboard,
    rpcGetFriendActivity: rpcGetFriendActivity,
    rpcGetFriendRequests: rpcGetFriendRequests,
    rpcGetFriends: rpcGetFriends,
    rpcGetGameSettings: rpcGetGameSettings,
    rpcGetHomeConfig: rpcGetHomeConfig,
    rpcGetLeaderboard: rpcGetLeaderboard,
    rpcGetMatchHistory: rpcGetMatchHistory,
    rpcGetMyReferralCode: rpcGetMyReferralCode,
    rpcGetMyTournaments: rpcGetMyTournaments,
    rpcTelegramPreferences: rpcTelegramPreferences,
    rpcGetNotificationPreferences: rpcGetNotificationPreferences,
    rpcGetNotifications: rpcGetNotifications,
    rpcGetOnlineStats: rpcGetOnlineStats,
    rpcGetProfile: rpcGetProfile,
    rpcGetQuestionStats: rpcGetQuestionStats,
    rpcGetQuestions: rpcGetQuestions,
    rpcGetRankTiers: rpcGetRankTiers,
    rpcGetSeasonLeaderboard: rpcGetSeasonLeaderboard,
    rpcGetSpectatorMatches: rpcGetSpectatorMatches,
    rpcGetTournaments: rpcGetTournaments,
    rpcGetTournamentDetails: rpcGetTournamentDetails,
    rpcGetUserEngagement: rpcAdminGetUserEngagement,
    rpcHealthCheck: rpcHealthCheck,
    rpcInitiateDonation: rpcInitiateDonation,
    rpcMarkNotificationRead: rpcMarkNotificationRead,
    rpcOnlinePing: rpcOnlinePing,
    rpcRegisterForTournament: rpcRegisterForTournament,
    rpcRegisterPushToken: rpcRegisterPushToken,
    rpcRejectFriendRequest: rpcRejectFriendRequest,
    rpcRemoveFriend: rpcRemoveFriend,
    rpcReportTournamentMatchResult: rpcReportTournamentMatchResult,
    rpcSearchUsersRateLimited: rpcSearchUsersRateLimited,
    rpcSendFriendRequestRateLimited: rpcSendFriendRequestRateLimited,
    rpcServerStatus: rpcServerStatus,
    rpcStartBotMatch: rpcStartBotMatch,
    rpcStartPracticeMatch: rpcStartPracticeMatch,
    rpcAbandonMatchStartup: rpcAbandonMatchStartup,
    rpcStartTournamentMatch: rpcStartTournamentMatch,
    rpcTelegramAuth: rpcTelegramAuth,
    rpcTelegramWebLogin: rpcTelegramWebLogin,
    rpcTournamentReadyCheck: rpcTournamentReadyCheck,
    rpcUnblockUser: rpcUnblockUser,
    rpcUpdateNotificationPreferences: rpcUpdateNotificationPreferences,
    rpcGetPlayerProfile: rpcGetPlayerProfile,
    rpcUpdateProfile: rpcUpdateProfile,
    rpcGetProfileEditor: rpcGetProfileEditor,
    rpcGetProfileMedia: rpcGetProfileMedia,
    rpcValidateReferralCode: rpcValidateReferralCode,
    rpcWebLogin: rpcWebLogin,
    rpcWebLogout: rpcWebLogout,
    rpcWebRegister: rpcWebRegister,
    rpcWithdrawFromTournament: rpcWithdrawFromTournament,
  });

  // Create leaderboards
  createLeaderboards(nk, logger);


  // Pre-warm question cache for all categories (reduces DB load on first matches)
  logger.info('Pre-warming question cache...');
  var allCategoriesForCache = getCategoriesFromDb(nk, logger);
  for (var categoryId in allCategoriesForCache) {
    refreshQuestionCache(categoryId, nk, logger);
  }
  logger.info('Question cache pre-warmed for ' + Object.keys(allCategoriesForCache).length + ' categories');

  // Participation records identify their runtime. Reads reconcile a missing
  // runtime; startup must never clear another node's active ownership.

  // Legacy achievement cleanup was retired: progression state survives every startup.

  // Start rate limit cleanup every 5 minutes
  // Note: Nakama doesn't have setInterval, cleanup happens on check

  // Progression RPCs use authoritative SQL accounting and owner-scoped projections.
  initializer.registerRpc('export_my_progression', rpcExportMyProgression);
  initializer.registerRpc('get_progression_catalog', rpcGetProgressionCatalog);
  initializer.registerRpc('get_my_progression', rpcGetMyProgression);
  initializer.registerRpc('get_my_topic_progression', rpcGetMyTopicProgression);
  initializer.registerRpc('list_my_achievements', rpcListMyAchievements);
  initializer.registerRpc('list_my_rewards', rpcListMyRewards);
  initializer.registerRpc('get_progression_receipt', rpcGetProgressionReceipt);
  initializer.registerRpc('list_progression_receipts', rpcListProgressionReceipts);
  initializer.registerRpc('get_player_progression', rpcGetPlayerProgression);
  initializer.registerRpc('update_progression_profile', rpcUpdateProgressionProfile);
  initializer.registerRpc('ack_progression_celebrations', rpcAckProgressionCelebrations);
  initializer.registerRpc('admin_progression_overview', rpcAdminProgressionOverview);
  initializer.registerRpc('admin_progression_player', rpcAdminProgressionPlayer);
  initializer.registerRpc('admin_progression_sources', rpcAdminProgressionSources);
  initializer.registerRpc('admin_progression_draft_save', rpcAdminProgressionDraftSave);
  initializer.registerRpc('admin_progression_preview', rpcAdminProgressionPreview);
  initializer.registerRpc('admin_progression_publish', rpcAdminProgressionPublish);
  initializer.registerRpc('admin_progression_retry', rpcAdminProgressionRetry);
  initializer.registerRpc('admin_progression_correct', rpcAdminProgressionCorrect);
  initializer.registerRpc('admin_progression_reconcile', rpcAdminProgressionReconcile);
  initializer.registerRpc('_cron_progression_reconcile', rpcCronProgressionReconcile);

  // Register RPCs - Health & Monitoring
  initializer.registerRpc('question_image', rpcQuestionImage);
  initializer.registerRpc('category_image', rpcCategoryImage);
  initializer.registerRpc('community_read', rpcCommunityRead);
  initializer.registerRpc('community_write', rpcCommunityWrite);
  initializer.registerRpc('community_media', rpcCommunityMedia);
  initializer.registerRpc('admin_community_media', rpcAdminCommunityMedia);
  initializer.registerRpc('admin_community_read', rpcAdminCommunityRead);
  initializer.registerRpc('admin_community_write', rpcAdminCommunityWrite);
  initializer.registerRpc('_cron_community_dispatch', rpcCronCommunityDispatch);

  initializer.registerRpc('admin_tournament_operations', rpcAdminTournamentOperations);
  initializer.registerRpc('admin_preview_tournament_operations', rpcAdminPreviewTournamentOperations);
  initializer.registerRpc('admin_mutate_tournament_operations', rpcAdminMutateTournamentOperations);
  initializer.registerRpc('get_tournament_operations', rpcGetTournamentOperations);
  initializer.registerRpc('tournament_operations_action', rpcTournamentOperationsAction);
  initializer.registerRpc('health_check', rpcHealthCheck);
  initializer.registerRpc('server_status', rpcServerStatus);
  initializer.registerRpc('online_stats', rpcGetOnlineStats);
  initializer.registerRpc('online_ping', rpcOnlinePing);

  // Register RPCs - Authentication & User
  initializer.registerRpc('telegram_auth', rpcTelegramAuth);
  initializer.registerRpc('get_profile', rpcGetProfile);
  initializer.registerRpc('get_detailed_profile', rpcGetDetailedProfile);
  initializer.registerRpc('get_match_history', rpcGetMatchHistory);
  initializer.registerRpc('get_match_result', rpcGetMatchResult);
  initializer.registerRpc('get_match_archive', rpcGetMatchArchive);
  initializer.registerRpc('get_match_review', rpcGetMatchReview);
  initializer.registerRpc('get_report_reasons', rpcGetReportReasons);
  initializer.registerRpc('get_my_reports', rpcGetMyReports);
  initializer.registerRpc('submit_report', rpcSubmitReport);
  initializer.registerRpc('admin_list_reports', rpcAdminListReports);
  initializer.registerRpc('admin_get_report', rpcAdminGetReport);
  initializer.registerRpc('admin_review_report', rpcAdminReviewReport);
  initializer.registerRpc('admin_list_report_reasons', rpcAdminListReportReasons);
  initializer.registerRpc('admin_save_report_reason', rpcAdminSaveReportReason);

  // Register auth hooks
  initializer.registerRpc('list_direct_chats', rpcListDirectChats);
  initializer.registerRpc('get_direct_chat', rpcGetDirectChat);
  initializer.registerRpc('send_direct_message', rpcSendDirectMessage);
  initializer.registerRpc('read_direct_chat', rpcReadDirectChat);
  initializer.registerRpc('mutate_direct_message', rpcMutateDirectMessage);
  initializer.registerRpc('manage_direct_chat', rpcManageDirectChat);
  initializer.registerRpc('direct_chat_alert', rpcDirectChatAlert);
  initializer.registerRpc('search_direct_messages', rpcSearchDirectMessages);
  initializer.registerRpc('get_direct_chat_context', rpcDirectChatContext);
  initializer.registerRpc('get_direct_chat_stickers', rpcDirectChatStickers);
  initializer.registerRpc('set_direct_message_reaction', rpcSetDirectMessageReaction);
  initializer.registerRtBefore('ChannelJoin', beforeNativeChat);
  initializer.registerRtBefore('ChannelMessageSend', beforeNativeChat);
  initializer.registerRtBefore('ChannelMessageUpdate', beforeNativeChat);
  initializer.registerRtBefore('ChannelMessageRemove', beforeNativeChat);
  initializer.registerBeforeListChannelMessages(beforeNativeChat);
  initializer.registerBeforeAuthenticateCustom(beforeAuthenticateCustom);
  initializer.registerAfterAuthenticateCustom(afterAuthenticateCustom);
  initializer.registerBeforeLinkCustom(beforeNativeIdentityMutation);
  initializer.registerBeforeUnlinkCustom(beforeNativeIdentityMutation);
  initializer.registerBeforeWriteStorageObjects(beforeNativeStorageMutation);
  initializer.registerBeforeDeleteStorageObjects(beforeNativeStorageMutation);

  // Register RPCs - Game Data
  initializer.registerRpc('get_categories', rpcGetCategories);
  initializer.registerRpc('get_topic_activity', rpcGetTopicActivity);
  initializer.registerRpc('get_topic_follows', rpcGetTopicFollows);
  initializer.registerRpc('set_topic_follow', rpcSetTopicFollow);
  initializer.registerRpc('get_leaderboard', rpcGetLeaderboard);
  initializer.registerRpc('get_category_mmr', rpcGetCategoryMmr);
  initializer.registerRpc('get_question_stats', rpcGetQuestionStats);
  initializer.registerRpc('start_bot_match', rpcStartBotMatch);
  initializer.registerRpc('admin_get_ranked_conduct', rpcAdminGetRankedConduct);
  initializer.registerRpc('admin_lift_ranked_restriction', rpcAdminLiftRankedRestriction);
  initializer.registerRpc('get_ranked_conduct', rpcGetRankedConduct);
  initializer.registerRpc('match_control', rpcMatchControl);
  initializer.registerRpc('start_practice_match', rpcStartPracticeMatch);
  initializer.registerRpc('abandon_match_startup', rpcAbandonMatchStartup);

  // Register RPCs - Friends System (with rate limiting for abuse-prone operations)
  initializer.registerRpc('get_friends', rpcGetFriends);
  initializer.registerRpc('get_friend_requests', rpcGetFriendRequests);
  initializer.registerRpc('get_friend_activity', rpcGetFriendActivity);
  initializer.registerRpc('search_users', rpcSearchUsersRateLimited);
  initializer.registerRpc('send_friend_request', rpcSendFriendRequestRateLimited);
  initializer.registerRpc('accept_friend_request', rpcAcceptFriendRequest);
  initializer.registerRpc('reject_friend_request', rpcRejectFriendRequest);
  initializer.registerRpc('remove_friend', rpcRemoveFriend);
  initializer.registerRpc('challenge_friend', rpcChallengeFriendRateLimited);
  initializer.registerRpc('block_user', rpcBlockUserRateLimited);

  // Register RPCs - Profile Management
  initializer.registerRpc('get_player_profile', rpcGetPlayerProfile);
  initializer.registerRpc('get_player_follows', rpcGetPlayerFollows);
  initializer.registerRpc('list_player_follows', rpcListPlayerFollows);
  initializer.registerRpc('set_player_follow', rpcSetPlayerFollowRateLimited);
  initializer.registerRpc('update_profile', rpcUpdateProfile);
  initializer.registerRpc('get_profile_editor', rpcGetProfileEditor);
  initializer.registerRpc('get_profile_media', rpcGetProfileMedia);
  if (ctx.env['ALLOW_QUESTION_PREVIEW'] === 'true') {
    initializer.registerRpc('get_questions', rpcGetQuestions);
    logger.info('Question preview RPC enabled');
  } else {
    logger.info('Question preview RPC disabled');
  }

  // Register RPCs - Admin Panel
  initializer.registerRpc('admin_authenticate', rpcAdminAuthenticate);
  initializer.registerRpc('admin_verify_session', rpcAdminVerifySession);
  initializer.registerRpc('admin_get_preferences', rpcAdminGetPreferences);
  initializer.registerRpc('admin_update_preferences', rpcAdminUpdatePreferences);
  initializer.registerRpc('admin_upsert_saved_view', rpcAdminUpsertSavedView);
  initializer.registerRpc('admin_delete_saved_view', rpcAdminDeleteSavedView);
  initializer.registerRpc('admin_get_dashboard_snapshot', rpcAdminGetDashboardSnapshot);
  initializer.registerRpc('admin_get_jobs_snapshot', rpcAdminGetJobsSnapshot);
  initializer.registerRpc('admin_get_dashboard_stats', rpcAdminGetDashboardStats);
  initializer.registerRpc('admin_get_activity_chart', rpcAdminGetActivityChart);
  initializer.registerRpc('admin_question_workspace', rpcAdminQuestionWorkspace);
  initializer.registerRpc('admin_question_imports', rpcAdminQuestionImports);
  initializer.registerRpc('admin_list_questions', rpcAdminListQuestions);
  initializer.registerRpc('admin_get_question', rpcAdminGetQuestion);
  initializer.registerRpc('admin_create_question', rpcAdminCreateQuestion);
  initializer.registerRpc('admin_update_question', rpcAdminUpdateQuestion);
  initializer.registerRpc('admin_delete_question', rpcAdminDeleteQuestion);
  initializer.registerRpc('admin_bulk_delete_questions', rpcAdminBulkDeleteQuestions);
  initializer.registerRpc('admin_toggle_question', rpcAdminToggleQuestion);
  initializer.registerRpc('admin_bulk_import_questions', rpcAdminBulkImportQuestions);
  initializer.registerRpc('admin_export_questions', rpcAdminExportQuestions);
  initializer.registerRpc('admin_refresh_question_cache', rpcAdminRefreshQuestionCache);
  initializer.registerRpc('admin_list_users', rpcAdminListUsers);
  initializer.registerRpc('admin_get_user', rpcAdminGetUser);
  initializer.registerRpc('admin_update_user_mmr', rpcAdminUpdateUserMmr);
  initializer.registerRpc('admin_repair_user_mmr_projection', rpcAdminRepairUserMmrProjection);
  initializer.registerRpc('admin_update_user_topic_mmr', rpcAdminUpdateUserTopicMmr);
  initializer.registerRpc('admin_repair_user_topic_mmr_projection', rpcAdminRepairUserTopicMmrProjection);
  initializer.registerRpc('admin_start_ranked_reset', rpcAdminStartRankedReset);
  initializer.registerRpc('admin_continue_ranked_reset', rpcAdminContinueRankedReset);
  initializer.registerRpc('admin_get_ranked_reset_status', rpcAdminGetRankedResetStatus);
  initializer.registerRpc('admin_ban_user', rpcAdminBanUser);
  initializer.registerRpc('admin_unban_user', rpcAdminUnbanUser);
  initializer.registerRpc('admin_list_matches', rpcAdminListMatches);
  initializer.registerRpc('admin_get_match', rpcAdminGetMatch);
  initializer.registerRpc('admin_begin_question_export', rpcAdminBeginQuestionExport);
  initializer.registerRpc('admin_category_impact', rpcAdminCategoryImpact);
  initializer.registerRpc('admin_tournament_preflight', rpcAdminTournamentPreflight);
  initializer.registerRpc('admin_list_categories', rpcAdminListCategories);
  initializer.registerRpc('admin_create_category', rpcAdminCreateCategory);
  initializer.registerRpc('admin_update_category', rpcAdminUpdateCategory);
  initializer.registerRpc('admin_delete_category', rpcAdminDeleteCategory);
  initializer.registerRpc('admin_reorder_categories', rpcAdminReorderCategories);
  initializer.registerRpc('admin_list_bans', rpcAdminListBans);
  initializer.registerRpc('admin_get_ai_settings', rpcAdminGetAiSettings);
  initializer.registerRpc('admin_update_ai_settings', rpcAdminUpdateAiSettings);
  initializer.registerRpc('admin_toggle_ai_kill_switch', rpcAdminToggleAiKillSwitch);
  initializer.registerRpc('admin_upsert_ai_category_override', rpcAdminUpsertAiCategoryOverride);
  initializer.registerRpc('admin_delete_ai_category_override', rpcAdminDeleteAiCategoryOverride);
  initializer.registerRpc('admin_set_ai_provider_credential', rpcAdminSetAiProviderCredential);
  initializer.registerRpc('admin_list_ai_provider_profiles', rpcAdminListAiProviderProfiles);
  initializer.registerRpc('admin_create_ai_provider_profile', rpcAdminCreateAiProviderProfile);
  initializer.registerRpc('admin_update_ai_provider_profile', rpcAdminUpdateAiProviderProfile);
  initializer.registerRpc('admin_delete_ai_provider_profile', rpcAdminDeleteAiProviderProfile);
  initializer.registerRpc('admin_list_ai_source_packs', rpcAdminListAiSourcePacks);
  initializer.registerRpc('admin_create_ai_source_pack', rpcAdminCreateAiSourcePack);
  initializer.registerRpc('admin_update_ai_source_pack', rpcAdminUpdateAiSourcePack);
  initializer.registerRpc('admin_delete_ai_source_pack', rpcAdminDeleteAiSourcePack);
  initializer.registerRpc('admin_generate_ai_questions', rpcAdminGenerateAiQuestions);
  initializer.registerRpc('admin_control_ai_schedule', rpcAdminControlAiSchedule);
  initializer.registerRpc('admin_list_ai_generation_jobs', rpcAdminListAiGenerationJobs);
  initializer.registerRpc('admin_get_ai_generation_job', rpcAdminGetAiGenerationJob);
  initializer.registerRpc('admin_list_ai_review_queue', rpcAdminListAiReviewQueue);
  initializer.registerRpc('admin_approve_ai_question', rpcAdminApproveAiQuestion);
  initializer.registerRpc('admin_reject_ai_question', rpcAdminRejectAiQuestion);
  initializer.registerRpc('admin_retry_ai_question', rpcAdminRetryAiQuestion);
  // Register RPCs - Rank Tiers
  initializer.registerRpc('get_rank_tiers', rpcGetRankTiers);
  initializer.registerRpc('admin_list_rank_tiers', rpcAdminListRankTiers);
  initializer.registerRpc('admin_create_rank_tier', rpcAdminCreateRankTier);
  initializer.registerRpc('admin_update_rank_tier', rpcAdminUpdateRankTier);
  initializer.registerRpc('admin_delete_rank_tier', rpcAdminDeleteRankTier);

  // Register RPCs - Home Page Control
  initializer.registerRpc('get_home_config', rpcGetHomeConfig);
  initializer.registerRpc('admin_list_banners', rpcAdminListBanners);
  initializer.registerRpc('admin_get_home_control_snapshot', rpcAdminGetHomeControlSnapshot);
  initializer.registerRpc('admin_publish_home', rpcAdminPublishHome);
  initializer.registerRpc('admin_create_banner', rpcAdminCreateBanner);
  initializer.registerRpc('admin_update_banner', rpcAdminUpdateBanner);
  initializer.registerRpc('admin_delete_banner', rpcAdminDeleteBanner);
  initializer.registerRpc('admin_list_home_sections', rpcAdminListHomeSections);
  initializer.registerRpc('admin_update_home_sections', rpcAdminUpdateHomeSections);
  initializer.registerRpc('admin_list_featured_items', rpcAdminListFeaturedItems);
  initializer.registerRpc('admin_set_featured_items', rpcAdminSetFeaturedItems);

  initializer.registerRpc('announcements_read', rpcAnnouncementsRead);
  initializer.registerRpc('announcements_interact', rpcAnnouncementsInteract);
  initializer.registerRpc('admin_announcements_read', rpcAdminAnnouncementsRead);
  initializer.registerRpc('admin_announcements_write', rpcAdminAnnouncementsWrite);
  initializer.registerRpc('announcement_media', rpcAnnouncementMedia);

  initializer.registerRpc('admin_preview_competition_removal', rpcAdminPreviewCompetitionRemoval);
  initializer.registerRpc('admin_remove_competition', rpcAdminRemoveCompetition);
  initializer.registerRpc('admin_get_competition_removal_receipt', rpcAdminGetCompetitionRemovalReceipt);

  // Register RPCs - Audit Log
  initializer.registerRpc('admin_list_audit_logs', rpcAdminListAuditLogs);
  initializer.registerRpc('admin_get_audit_log', rpcAdminGetAuditLog);

  // Register RPCs - Game Settings
  initializer.registerRpc('get_game_settings', rpcGetGameSettings);
  initializer.registerRpc('admin_update_game_settings', rpcAdminUpdateGameSettings);

  logger.info('Admin panel RPCs registered');

  // Register RPCs - Seasons
  initializer.registerRpc('get_current_season', rpcGetCurrentSeason);
  initializer.registerRpc('get_season_leaderboard', rpcGetSeasonLeaderboard);
  initializer.registerRpc('admin_list_seasons', rpcAdminListSeasons);
  initializer.registerRpc('admin_create_season', rpcAdminCreateSeason);
  initializer.registerRpc('admin_end_season', rpcAdminEndSeason);
  initializer.registerRpc('get_season_overview_v2', seasonV2.rpcGetSeasonOverviewV2);
  initializer.registerRpc('get_season_rules_v2', seasonV2.rpcGetSeasonRulesV2);
  initializer.registerRpc('list_season_standings_v2', seasonV2.rpcListSeasonStandingsV2);
  initializer.registerRpc('list_my_season_results_v2', seasonV2.rpcListMySeasonResultsV2);
  initializer.registerRpc('get_season_outcome_v2', seasonV2.rpcGetSeasonOutcomeV2);
  initializer.registerRpc('list_season_rewards_v2', seasonV2.rpcListSeasonRewardsV2);
  initializer.registerRpc('ack_season_receipt_v2', seasonV2.rpcAckSeasonReceiptV2);
  initializer.registerRpc('list_unseen_season_rewards_v1', seasonV2.rpcListUnseenSeasonRewardsV1);
  initializer.registerRpc('get_season_match_result_v2', rpcGetSeasonMatchResultV2);
  initializer.registerRpc('admin_list_seasons_v2', seasonV2.rpcAdminListSeasonsV2);
  initializer.registerRpc('admin_get_season_v2', seasonV2.rpcAdminGetSeasonV2);
  initializer.registerRpc('admin_save_season_v2', seasonV2.rpcAdminSaveSeasonV2);
  initializer.registerRpc('admin_validate_season_v2', seasonV2.rpcAdminValidateSeasonV2);
  initializer.registerRpc('admin_preview_season_v2', seasonV2.rpcAdminPreviewSeasonV2);
  initializer.registerRpc('admin_publish_season_v2', seasonV2.rpcAdminPublishSeasonV2);
  initializer.registerRpc('admin_season_operation_v2', seasonV2.rpcAdminSeasonOperationV2);
  initializer.registerRpc('admin_preview_season_correction_v2', seasonV2.rpcAdminPreviewSeasonCorrectionV2);
  initializer.registerRpc('admin_list_season_cases_v2', seasonV2.rpcAdminListSeasonCasesV2);
  initializer.registerRpc('admin_get_season_case_v2', seasonV2.rpcAdminGetSeasonCaseV2);
  initializer.registerRpc('admin_review_season_case_v2', seasonV2.rpcAdminReviewSeasonCaseV2);
  initializer.registerRpc('admin_create_season_case_v2', seasonV2.rpcAdminCreateSeasonCaseV2);
  initializer.registerRpc('admin_get_season_job_v2', seasonV2.rpcAdminGetSeasonJobV2);
  initializer.registerRpc('admin_list_season_participants_v2', seasonV2.rpcAdminListSeasonParticipantsV2);
  initializer.registerRpc('admin_get_season_participant_v2', seasonV2.rpcAdminGetSeasonParticipantV2);
  initializer.registerRpc('admin_list_season_audit_v2', seasonV2.rpcAdminListSeasonAuditV2);
  initializer.registerRpc('admin_get_season_control_v2', seasonV2.rpcAdminGetSeasonControlV2);
  initializer.registerRpc('admin_update_season_control_v2', seasonV2.rpcAdminUpdateSeasonControlV2);
  initializer.registerRpc('admin_list_season_control_audit_v2', seasonV2.rpcAdminListSeasonControlAuditV2);
  initializer.registerRpc('admin_season_dependency_impact_v2', rpcAdminSeasonDependencyImpactV2);
  initializer.registerRpc('_cron_seasons_v2', seasonV2.rpcSeasonMaintenanceV2);
  initializer.registerRpc('get_season_championship_v1', seasonV2.rpcGetSeasonChampionshipV1);
  initializer.registerRpc('list_own_championship_honors_v1', seasonV2.rpcListOwnChampionshipHonorsV1);
  initializer.registerRpc('respond_season_championship_v1', seasonV2.rpcRespondSeasonChampionshipV1);
  initializer.registerRpc('list_season_championship_results_v1', seasonV2.rpcListSeasonChampionshipResultsV1);
  initializer.registerRpc('admin_get_season_championship_v1', seasonV2.rpcAdminGetSeasonChampionshipV1);
  initializer.registerRpc('admin_save_season_championship_v1', seasonV2.rpcAdminSaveSeasonChampionshipV1);
  initializer.registerRpc('admin_operate_season_championship_v1', seasonV2.rpcAdminOperateSeasonChampionshipV1);
  initializer.registerRpc('admin_list_season_championship_candidates_v1', seasonV2.rpcAdminListSeasonChampionshipCandidatesV1);
  initializer.registerRpc('admin_review_season_championship_candidate_v1', seasonV2.rpcAdminReviewSeasonChampionshipCandidateV1);
  initializer.registerRpc('admin_check_in_season_championship_v1', seasonV2.rpcAdminCheckInSeasonChampionshipV1);
  initializer.registerRpc('admin_list_season_championship_fulfillments_v1', seasonV2.rpcAdminListSeasonChampionshipFulfillmentsV1);
  initializer.registerRpc('admin_record_season_championship_fulfillment_v1', seasonV2.rpcAdminRecordSeasonChampionshipFulfillmentV1);
  initializer.registerRpc('admin_list_season_championship_audit_v1', seasonV2.rpcAdminListSeasonChampionshipAuditV1);
  initializer.registerRpc('admin_season_setup_options_v1', seasonV2.rpcAdminSeasonSetupOptionsV1);
  initializer.registerRpc('admin_get_season_workflow_v1', seasonV2.rpcAdminGetSeasonWorkflowV1);
  initializer.registerRpc('admin_review_season_setup_v1', seasonV2.rpcAdminReviewSeasonSetupV1);
  initializer.registerRpc('admin_schedule_season_setup_v1', seasonV2.rpcAdminScheduleSeasonSetupV1);
  initializer.registerRpc('admin_control_season_series_v1', seasonV2.rpcAdminControlSeasonSeriesV1);

  // Register RPCs - Tournaments
  initializer.registerRpc('get_tournaments', rpcGetTournaments);
  initializer.registerRpc('get_tournament_details', rpcGetTournamentDetails);
  initializer.registerRpc('register_for_tournament', rpcRegisterForTournamentRateLimited);
  initializer.registerRpc('withdraw_from_tournament', rpcWithdrawFromTournament);
  initializer.registerRpc('withdraw_from_waitlist', rpcWithdrawFromWaitlist);
  initializer.registerRpc('get_my_tournaments', rpcGetMyTournaments);
  initializer.registerRpc('get_current_tournament_action', rpcGetCurrentTournamentAction);
  initializer.registerRpc('start_tournament_match', rpcStartTournamentMatchRateLimited);
  initializer.registerRpc('report_tournament_match_result', rpcReportTournamentMatchResult);
  initializer.registerRpc('admin_create_tournament', rpcAdminCreateTournament);
  initializer.registerRpc('admin_update_tournament', rpcAdminUpdateTournament);
  initializer.registerRpc('admin_start_tournament', rpcAdminStartTournament);
  initializer.registerRpc('admin_cancel_tournament', rpcAdminCancelTournament);
  initializer.registerRpc('admin_delete_tournament', rpcAdminDeleteTournament);
  initializer.registerRpc('admin_pause_tournament', rpcAdminPauseTournament);
  initializer.registerRpc('admin_resume_tournament', rpcAdminResumeTournament);
  initializer.registerRpc('admin_disqualify_participant', rpcAdminDisqualifyParticipant);
  initializer.registerRpc('admin_forfeit_participant', rpcAdminForfeitParticipant);
  initializer.registerRpc('admin_update_participant_seed', rpcAdminUpdateParticipantSeed);
  initializer.registerRpc('admin_shuffle_tournament_seeds', rpcAdminShuffleTournamentSeeds);
  initializer.registerRpc('admin_repair_tournament_best_of', rpcAdminRepairTournamentBestOf);
  initializer.registerRpc('admin_get_tournament_progress_snapshot', rpcAdminGetTournamentProgressSnapshot);
  initializer.registerRpc('admin_recover_tournament_progress', rpcAdminRecoverTournamentProgress);
  initializer.registerRpc('admin_tournament_qualification', rpcAdminTournamentQualification);
  initializer.registerRpc('admin_replay_tournament_tiebreak', rpcAdminReplayTournamentTiebreak);
  initializer.registerRpc('admin_tournament_invitations', rpcAdminTournamentInvitations);
  initializer.registerRpc('respond_tournament_invitation', rpcRespondTournamentInvitation);

  // Register RPCs - Spectator
  initializer.registerRpc('get_spectator_matches', rpcGetSpectatorMatches);

  // Register RPCs - Notifications
  initializer.registerRpc('get_notifications', rpcGetNotifications);
  initializer.registerRpc('mark_notification_read', rpcMarkNotificationRead);
  initializer.registerRpc('register_push_token', rpcRegisterPushToken);
  initializer.registerRpc('_telegram_preferences', rpcTelegramPreferences);
  initializer.registerRpc('get_notification_preferences', rpcGetNotificationPreferences);
  initializer.registerRpc('update_notification_preferences', rpcUpdateNotificationPreferences);

  // Register RPCs - Analytics
  initializer.registerRpc('admin_get_analytics_dashboard', rpcAdminGetAnalyticsDashboard);
  initializer.registerRpc('admin_get_user_engagement', rpcAdminGetUserEngagement);
  initializer.registerRpc('admin_get_question_analytics', rpcAdminGetQuestionAnalytics);
  initializer.registerRpc('admin_get_tournament_analytics', rpcAdminGetTournamentAnalytics);
  initializer.registerRpc('admin_get_retention_cohorts', rpcAdminGetRetentionCohorts);

  // Register RPCs - Donations
  initializer.registerRpc('initiate_donation', rpcInitiateDonation);
  initializer.registerRpc('confirm_donation', rpcConfirmDonation);
  initializer.registerRpc('get_donation_availability', rpcGetDonationAvailability);
  initializer.registerRpc('get_donor_leaderboard', rpcGetDonorLeaderboard);
  initializer.registerRpc('admin_get_donation_stats', rpcAdminGetDonationStats);

  // Register RPCs - Telegram Stars Payments
  initializer.registerRpc('create_stars_invoice', rpcCreateStarsInvoiceRateLimited);
  initializer.registerRpc('confirm_stars_payment', rpcConfirmStarsPaymentRateLimited);

  // Register RPCs - Block System
  initializer.registerRpc('get_blocked_users', rpcGetBlockedUsers);
  initializer.registerRpc('unblock_user', rpcUnblockUser);

  // Register RPCs - Challenge System
  initializer.registerRpc('accept_challenge', rpcAcceptChallenge);
  initializer.registerRpc('decline_challenge', rpcDeclineChallenge);
  initializer.registerRpc('saved_challenges', rpcSavedChallenges);

  // Register RPCs - Web Authentication & Referral System
  initializer.registerRpc('telegram_web_login', rpcTelegramWebLogin);
  initializer.registerRpc('validate_referral_code', rpcValidateReferralCode);
  initializer.registerRpc('web_register', rpcWebRegister);
  initializer.registerRpc('web_login', rpcWebLogin);
  initializer.registerRpc('web_logout', rpcWebLogout);
  initializer.registerRpc('get_my_referral_code', rpcGetMyReferralCode);
  initializer.registerRpc('admin_create_referral_code', rpcAdminCreateReferralCode);
  initializer.registerRpc('admin_list_referral_codes', rpcAdminListReferralCodes);
  initializer.registerRpc('admin_toggle_referral_code', rpcAdminToggleReferralCode);
  initializer.registerRpc('admin_get_referral_code_usage', rpcAdminGetReferralCodeUsage);

  logger.info('Feature RPCs registered (config, seasons, tournaments, notifications, analytics, donations, payments, blocking, challenges, web-auth, referrals)');

  // Register matchmaker callback
  initializer.registerRtBefore('MatchmakerAdd', beforeMatchmakerAdd);
  initializer.registerRpc('begin_matchmaking', rpcBeginMatchmaking);
  initializer.registerRpc('admin_fair_play_list', rpcAdminFairPlayList);
  initializer.registerRpc('admin_fair_play_get', rpcAdminFairPlayGet);
  initializer.registerRpc('admin_fair_play_review', rpcAdminFairPlayReview);
  initializer.registerRpc('_cron_fair_play_scan', rpcCronFairPlayScan);
  initializer.registerRpc('cancel_matchmaking', rpcCancelMatchmaking);
  initializer.registerRpc('get_matchmaking_status', rpcGetMatchmakingStatus);
  initializer.registerMatchmakerMatched(onMatchmakerMatched);

  // Register authoritative match handler
  initializer.registerMatch('quiz_match', {
    matchInit: matchInit,
    matchJoinAttempt: matchJoinAttempt,
    matchJoin: matchJoin,
    matchLeave: matchLeave,
    matchLoop: matchLoop,
    matchTerminate: matchTerminate,
    matchSignal: matchSignal,
  });

  // Register RPCs - Tournament Experience
  initializer.registerRpc('tournament_ready_check', rpcTournamentReadyCheck);
  initializer.registerRpc('check_active_tournament_match', rpcCheckActiveTournamentMatch);

  // Scheduled job RPCs - call these from an external scheduler (cron, cloud functions, etc.)
  initializer.registerRpc('_cron_tournament_noshow_check', rpcCronTournamentNoshowCheck);
  initializer.registerRpc('_cron_tournament_reminders', rpcCronTournamentReminders);
  initializer.registerRpc('_cron_tournament_status_sync', rpcCronTournamentStatusSync);
  initializer.registerRpc('_cron_tournament_qualification_dispatch', rpcCronTournamentQualificationDispatch);
  initializer.registerRpc('_cron_notification_cleanup', rpcCronNotificationCleanup);
  initializer.registerRpc('_cron_saved_challenges', rpcRunSavedChallengeCron);
  initializer.registerRpc('_cron_community_online_detector', rpcCronCommunityOnlineDetector);
  initializer.registerRpc('_cron_notification_campaign_dispatch', rpcCronNotificationCampaignDispatch);
  initializer.registerRpc('_cron_ai_generation_jobs', rpcCronAiGenerationJobs);

  logger.info('Tournament experience RPCs registered');
  logger.info('Beneficial Knowledge server initialized successfully');
};

var globalScope = (typeof globalThis !== 'undefined'
  ? globalThis
  : Function('return this')()) as unknown as { InitModule?: nkruntime.InitModule };
globalScope.InitModule = InitModule;
