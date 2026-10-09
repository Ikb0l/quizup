-- The corrected double-elimination calendar includes a separate reset wave.
-- Include that last possible series in its conservative per-player estimate.
ALTER FUNCTION tournament_operations_calendar_plan_with_pacing(tournaments,jsonb,jsonb)
 RENAME TO tournament_operations_calendar_schedule_with_pacing;

CREATE FUNCTION tournament_operations_calendar_plan_with_pacing(e tournaments,p_policy jsonb,p_pacing jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE plan jsonb; games integer;
BEGIN
 plan=tournament_operations_calendar_schedule_with_pacing(e,p_policy,p_pacing);
 games=(plan->>'waves')::integer*(5+(plan#>>'{policy,replayBudget}')::integer);
 RETURN plan||jsonb_build_object('maximumGamesPerPlayer',games,'questionBudgetPerPlayer',games*(e.question_count+15));
END $$;
