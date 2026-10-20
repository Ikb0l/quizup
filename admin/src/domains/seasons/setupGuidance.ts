import type { SeasonValidationIssue } from '../../../../server/src/shared/seasons';

// Labels match visible setup controls so recovery opens and focuses the actual field.
export function setupGuidance(issue: SeasonValidationIssue): { message: string; field?: string; action?: string } {
  const { code, path, message } = issue;
  if (code === 'topic_unready') return {message,field:'Topic',action:'Choose season topic'};
  if (path.startsWith('topics') || path === 'topicId' || code === 'topics_missing') return {message:'Choose a topic for the season. It must be active, public and enabled for ranked games.',field:'Topic',action:'Choose season topic'};
  if (/PRIVATE_LEAF|CONTENT_UNAVAILABLE|INVALID_QUESTION_POOL/.test(code) || path === 'finalConfig.online.topicKey') return {message,field:'Final question bank',action:'Choose question bank'};
  if (path.startsWith('name.')) {
    const field = path.endsWith('.uz') ? 'Season name (Uzbek)' : 'Season name';
    return {message:`${field} is required. Enter 1–100 characters of plain text.`,field};
  }
  if (path === 'endsAtMs') return {message:code === 'monthly_dates' ? message : 'Season duration must be 7–90 days. Set Ends between 7 and 90 days after Starts.',field:'Ends'};
  if (path === 'startsAtMs') return {message:code === 'invalid_rule' ? 'Starts is missing or invalid. Enter a future date and time in the selected timezone.' : message,field:'Starts'};
  if (path === 'timezone') return {message:'Choose a valid timezone. All dates are interpreted in that timezone.',field:'Timezone'};
  if (code === 'recurrence_manual_event') return {message:'Monthly repeat cannot include an in-person final or physical prizes. Turn off Repeat every month, or choose an online final without physical prizes.',field:'Repeat every month'};
  if (path.startsWith('final') || code.startsWith('CHAMPIONSHIP_')) {
    let field = 'Final format';
    if (/Schedule, check-in and appeals|schedule setting/i.test(message)) field='Schedule, check-in and appeals';
    else if (/RSVP|invitation|Invitations close|SCHEDULE_TOO_SHORT/i.test(message+' '+code)) field='Invitations close';
    else if (/event end|final ends|Championship end|scheduled rounds/i.test(message)) field='Final ends';
    else if (/final after|event starts|championship start/i.test(message)) field='Final starts';
    else if (/round window|playing hours|operations policy/i.test(message)) field='Schedule, check-in and appeals';
    else if (/venue/i.test(message)) field='Venue';
    else if (/Questions per game/i.test(message)) field='Questions per game';
    else if (/Answer time/i.test(message)) field='Seconds per question';
    else if (/Reserve places/i.test(message)) field='Reserve places';
    else if (/Minimum confirmed players/i.test(message)) field='Minimum confirmed players';
    else if (/capacity|invited players/i.test(message)) field='Final places';
    return {message,field};
  }
  if (code === 'worker_unready') return {message,field:'service',action:'Check season service'};
  return {message:code === 'invalid_rule' ? `${path}: ${message}. Correct this setting in Advanced rules, then return to Setup and review again.` : message};
}
