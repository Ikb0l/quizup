import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AdminLayout from '../src/components/layout/AdminLayout';
import Modal from '../src/components/Modal';
import { Button, Input, Select, Textarea, PageHeader, EmptyState, Badge } from '../src/components/ui';
import { useAdminAuthStore } from '../src/stores/authStore';
import { getCapabilitiesForRole } from '../src/lib/permissions';
import '../src/index.css';
useAdminAuthStore.setState({admin:{isAdmin:true,adminLevel:'super_admin',roleKey:'super_admin',userId:'fixture',telegramId:0,displayName:'Tournament operator',capabilities:getCapabilitiesForRole('super_admin'),featureFlags:[]},isAuthenticated:true,isLoading:false});
export function Workspace() {
  const [open,setOpen]=useState(false),[submitted,setSubmitted]=useState(0);
  return <div className="page-shell"><PageHeader title="Competition workspace" subtitle="Review schedules, participants and published results." actions={<Button onClick={()=>setOpen(true)}>Review a schedule change →</Button>}/>
    <section className="workspace-section"><h2>Find participants</h2><form className="admin-filters" onSubmit={e=>{e.preventDefault();setSubmitted(n=>n+1);}}><label>Player name<Input placeholder="Search by name"/></label><label>Attendance<Select defaultValue="all"><option value="all">All participants</option><option>Checked in</option></Select></label><Button type="submit">Search</Button><Button variant="secondary">Clear filters</Button></form><p role="status" className="mt-3">Requests sent: {submitted}</p></section>
    <section className="workspace-section"><h2>Match activity</h2><div className="workspace-table-wrap"><table className="workspace-table"><thead><tr><th>Player</th><th>Attendance</th><th>Decision</th></tr></thead><tbody><tr><td>Aziza Karimova</td><td><Badge variant="success">Checked in</Badge></td><td><Button variant="secondary" onClick={()=>setOpen(true)}>Review →</Button></td></tr><tr><td>Jamshid Aliyev</td><td><Badge variant="warning">Awaiting check-in</Badge></td><td><Button variant="ghost">View profile →</Button></td></tr></tbody></table></div></section>
    <EmptyState title="No unresolved reports" subtitle="New reports will appear here."/>
    <Modal open={open} onClose={()=>setOpen(false)} ariaLabel="Review schedule"><form className="bg-white rounded-xl p-5 max-w-2xl w-full space-y-4" onSubmit={e=>{e.preventDefault();setSubmitted(n=>n+1);setOpen(false);}}><h2>Review schedule</h2><p>Check the new dates and record the reason.</p><label className="workspace-field">Starts at<Input type="datetime-local" defaultValue="2026-12-20T15:00"/></label><label className="workspace-field">Decision<Select><option>Reschedule match</option></Select></label><label className="workspace-field">Reason<Textarea rows={4} defaultValue="Both participants agreed to the new time."/></label><details open><summary>Affected matches</summary>{Array.from({length:12},(_,i)=><p key={i} className="py-3 border-b border-slate-200">Round {i+1} · Players receive the updated schedule.</p>)}</details><div className="flex flex-wrap gap-2"><Button type="submit">Save decision</Button><Button variant="secondary" onClick={()=>setOpen(false)}>Cancel</Button></div></form></Modal>
  </div>;
}
createRoot(document.getElementById('root')!).render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/tournaments']}><Routes><Route element={<AdminLayout/>}><Route path="*" element={<Workspace/>}/></Route></Routes></MemoryRouter></QueryClientProvider>);
