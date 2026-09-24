function categoryForQuestion(question) {
  if (question.question_type === 'true_false_not_given') {
    return question.metadata?.variant === 'yes_no_not_given' ? 'ielts_ynng' : 'ielts_tfng';
  }
  if (question.question_type === 'mcq') return 'ielts_mcq';
  if (question.question_type === 'heading_match') return 'ielts_headings';
  throw new Error('Unknown IELTS question type: ' + question.question_type);
}
module.exports = { categoryForQuestion };
