import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import AiQuestionGenerationPage from './AiQuestionGenerationPage';
const mock = vi.hoisted(() => ({ reject: vi.fn().mockResolvedValue({}), snapshot: vi.fn(), generate: vi.fn() }));
vi.mock('../hooks/useCategories', () => ({ useCategories: () => ({categories:[{id:'math',categoryKey:'math',name:'Math'},{id:'science',categoryKey:'science',name:'Science'}],isLoading:false}) }));
vi.mock('../hooks/useRBAC', () => ({ useRBAC: () => ({isSuperAdmin:true}) }));
vi.mock('../stores/authStore', () => ({ useAdminAuthStore: (select: (state: { admin: { userId: string } }) => unknown) => select({admin:{userId:'audit-admin'}}) }));
vi.mock('../lib/toast', () => ({toastError:vi.fn(),toastSuccess:vi.fn()}));
vi.mock('../domains/aiQuestions/api', () => ({ fetchAiAdminSnapshot:mock.snapshot, generateAiQuestions:mock.generate, rejectAiQuestion:mock.reject, fetchAiReviewQueue:vi.fn().mockResolvedValue({items:[]}) }));
beforeEach(() => { localStorage.clear(); mock.generate.mockReset(); mock.reject.mockClear(); });

it('cancelling AI rejection does not reject a candidate', async () => {
  mock.snapshot.mockResolvedValue({settings:{enabled:true,killSwitch:false,autoPublish:false,strictMode:true,maxQuestionsPerRun:10,maxInputTokensPerRun:5000,maxOutputTokensPerRun:1000,dailyBudgetUsd:1,monthlyBudgetUsd:10,similarityThreshold:0.92,requireCitation:false,defaultLanguage:'en',allowedQuestionTypes:['mcq'],defaultProfileKey:''},categoryOverrides:[],profiles:[],sourcePacks:[],jobs:[],reviewQueue:[{id:'candidate-1',categoryKey:'math',questionText:'Two plus two?',questionType:'mcq',difficulty:'easy',options:['3','4'],correctIndex:1,explanation:'',citations:[],failureReasons:[],createdAt:'2026-10-23T00:00:00Z'}]});
  vi.spyOn(window,'prompt').mockReturnValue(null);
  render(<AiQuestionGenerationPage/>);
  fireEvent.click(await screen.findByRole('tab',{name:/Review queue/}));
  fireEvent.click(screen.getByRole('button',{name:'Reject'}));
  await waitFor(() => expect(window.prompt).toHaveBeenCalled());
  expect(mock.reject).not.toHaveBeenCalled();
});

it('definitive invalid generation input can be corrected and submitted', async () => {
  mock.snapshot.mockResolvedValue({settings:{enabled:true,killSwitch:false,autoPublish:false,strictMode:true,maxQuestionsPerRun:10,maxInputTokensPerRun:5000,maxOutputTokensPerRun:1000,dailyBudgetUsd:1,monthlyBudgetUsd:10,similarityThreshold:0.92,requireCitation:false,defaultLanguage:'en',allowedQuestionTypes:['mcq'],defaultProfileKey:''},categoryOverrides:[],profiles:[],sourcePacks:[],jobs:[],reviewQueue:[{id:'candidate-1',categoryKey:'math',questionText:'Two plus two?',questionType:'mcq',difficulty:'easy',options:['3','4'],correctIndex:1,explanation:'',citations:[],failureReasons:[],createdAt:'2026-10-23T00:00:00Z'}]});
  mock.generate.mockRejectedValue(new Error('AI_GENERATION_REJECTED: Valid categoryKey is required'));
  render(<AiQuestionGenerationPage/>);
  fireEvent.click(await screen.findByRole('button',{name:'Run Generation'}));
  await waitFor(() => expect(mock.generate).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(localStorage.getItem('admin:ai-generation-attempt:audit-admin')).toBeNull());
  fireEvent.change(screen.getByRole('combobox',{name:'Generation topic'}),{target:{value:'science'}});
  expect(localStorage.getItem('admin:ai-generation-attempt:audit-admin')).toBeNull();
  expect(screen.getByRole<HTMLButtonElement>('button',{name:'Run Generation'}).disabled).toBe(false);
  fireEvent.click(screen.getByRole('button',{name:'Run Generation'}));
  await waitFor(() => expect(mock.generate).toHaveBeenCalledTimes(2));
  expect(mock.generate.mock.calls[1][0].operationId).not.toBe(mock.generate.mock.calls[0][0].operationId);
  expect(mock.generate.mock.calls[1][0].categoryKey).toBe('science');
});

it('retains uncertain generation outcomes and retries the identical request', async () => {
  mock.snapshot.mockResolvedValue({settings:{enabled:true,killSwitch:false,autoPublish:false,strictMode:true,maxQuestionsPerRun:10,maxInputTokensPerRun:5000,maxOutputTokensPerRun:1000,dailyBudgetUsd:1,monthlyBudgetUsd:10,similarityThreshold:0.92,requireCitation:false,defaultLanguage:'en',allowedQuestionTypes:['mcq'],defaultProfileKey:''},categoryOverrides:[],profiles:[],sourcePacks:[],jobs:[],reviewQueue:[{id:'candidate-1',categoryKey:'math',questionText:'Two plus two?',questionType:'mcq',difficulty:'easy',options:['3','4'],correctIndex:1,explanation:'',citations:[],failureReasons:[],createdAt:'2026-10-23T00:00:00Z'}]});
  mock.generate.mockRejectedValue(new Error('HTTP 400: response lost after job commit'));
  render(<AiQuestionGenerationPage/>);
  fireEvent.click(await screen.findByRole('button',{name:'Run Generation'}));
  await waitFor(() => expect(mock.generate).toHaveBeenCalledTimes(1));
  await screen.findByRole('button',{name:'Retry saved request'});
  const first = mock.generate.mock.calls[0][0];
  expect(JSON.parse(localStorage.getItem('admin:ai-generation-attempt:audit-admin') || '{}')).toEqual(first);
  expect(screen.getByRole<HTMLButtonElement>('button',{name:'Run Generation'}).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:'Retry saved request'}));
  await waitFor(() => expect(mock.generate).toHaveBeenCalledTimes(2));
  expect(mock.generate.mock.calls[1][0]).toEqual(first);
});
