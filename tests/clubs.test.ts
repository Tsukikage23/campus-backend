import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';

vi.mock('../src/lib/redis.js', () => ({ redis: {} }));
vi.mock('../src/services/auth.service.js', () => ({
  SESSION_COOKIE_NAME: 'test',
  getUserFromSession: async (id: string) => db.user.findUnique({ where: { id } }),
}));

let db: PrismaClient;
let server: Server;
let base: string;
const admin = randomUUID(), host = randomUUID(), other = randomUUID(), student = randomUUID();
const name = 'Robotics ' + randomUUID();
const eventId = randomUUID();
const users = [admin, host, other, student];

describe.skipIf(!process.env.CLUB_TEST_DATABASE_URL)('club management with PostgreSQL', () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.CLUB_TEST_DATABASE_URL!;
    process.env.FRONTEND_ORIGIN = 'http://localhost:3000';
    db = (await import('../src/lib/prisma.js')).prisma;
    await db.user.createMany({ data: users.map(id => ({
      id, name: id, email: id + '@example.edu', googleId: id,
      role: id === admin ? 'ADMIN' : id === student ? 'STUDENT' : 'HOST',
    })) });
    const { app } = await import('../src/app.js');
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('Missing port');
    base = 'http://127.0.0.1:' + address.port;
  });

  afterAll(async () => {
    server?.close();
    if (!db) return;
    await db.event.deleteMany({ where: { id: eventId } });
    await db.club.deleteMany({ where: { name: { startsWith: name } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
  });

  function call(user: string, method = 'GET', path = '/clubs', body?: object, origin = 'http://localhost:3000') {
    return fetch(base + path, { method, headers: {
      cookie: 'test=' + user, 'Content-Type': 'application/json', origin,
    }, body: JSON.stringify(body) });
  }

  it('validates permissions, assignments and inputs', async () => {
    expect((await call('')).status).toBe(200);
    expect((await call(host, 'POST', '/clubs', { name })).status).toBe(403);
    expect((await call(admin, 'POST', '/clubs', { name: '  ' })).status).toBe(400);
    expect((await call(admin, 'POST', '/clubs', { name, hostId: student })).status).toBe(422);
    expect((await call(student, 'GET', '/clubs/bad')).status).toBe(400);
    expect((await call(student, 'GET', '/clubs?limit=101')).status).toBe(400);
  });

  it('supports the club lifecycle and retains linked events', async () => {
    const created = await call(admin, 'POST', '/clubs', { name, hostId: host });
    expect(created.status).toBe(201);
    const { club } = await created.json();
    const path = '/clubs/' + club.id;
    expect((await call(admin, 'POST', '/clubs', { name })).status).toBe(409);
    expect((await call(student, 'GET', path)).status).toBe(200);
    const result = await call(student, 'GET', '/clubs?q=' + encodeURIComponent(name.toLowerCase()));
    expect((await result.json()).clubs).toEqual([club]);
    expect((await call(student, 'PATCH', path, { name })).status).toBe(403);
    expect((await call(other, 'PATCH', path, { name })).status).toBe(404);
    expect((await call(host, 'PATCH', path, { hostId: other })).status).toBe(403);
    expect((await call(host, 'PATCH', path, { description: 'Robots' })).status).toBe(200);
    expect((await call(host, 'DELETE', path)).status).toBe(403);
    expect((await call(admin, 'DELETE', path, undefined, 'https://other.example')).status).toBe(403);
    expect((await call(admin, 'PATCH', path, { hostId: other })).status).toBe(200);
    expect((await call(host, 'PATCH', path, { name })).status).toBe(404);
    await db.event.create({ data: { id: eventId, title: name, startsAt: new Date(), clubId: club.id, flyerUrls: [] } });
    expect((await call(admin, 'DELETE', path)).status).toBe(204);
    expect((await db.event.findUniqueOrThrow({ where: { id: eventId } })).clubId).toBeNull();
    expect((await call(student, 'GET', path)).status).toBe(404);
  });

  it('serves the frontend and persists per-user event actions', async () => {
    expect(await (await call('', 'GET', '/')).text()).toContain('/app.js');
    const club = await db.club.create({data:{name:name+' Events',hostId:host}});
    const data = {clubId:club.id,title:'Workshop',description:'',category:'Tech',location:'Hall',startsAt:new Date(Date.now()+86400000).toISOString(),odEligible:true};
    expect((await call(other,'POST','/api/events',data)).status).toBe(403);
    expect((await call(student,'POST','/api/events',data)).status).toBe(403);
    const result=await call(host,'POST','/api/events',data);
    expect(result.status).toBe(201);
    const {id}=await result.json();
    const read=async (who:string)=>(await (await call(who,'GET','/api/events')).json()).find((e:{id:string})=>e.id===id);
    try {
      for(const enabled of [true,true,false]){
        for(const action of ['save','register']){
          expect((await call(student,'POST','/api/events/'+id+'/'+action,{enabled})).status).toBe(204);
        }
        expect(await read(student)).toMatchObject({saved:enabled,registered:enabled});
        expect(await read(host)).toMatchObject({saved:false,registered:false,attendees:Number(enabled)});
        expect(await read(student)).not.toHaveProperty('attendees');
      }
      expect((await call(student,'GET','/api/hosts')).status).toBe(403);
      expect(await (await call(student,'GET','/api/milestones')).json()).toEqual([]);
    }finally{
      await db.event.delete({where:{id}});
      await db.student.deleteMany({where:{email:student+'@example.edu'}});
      await db.club.delete({where:{id:club.id}});
    }
  });
  it('limits edits to managers and preserves cancellation notices for affected students', async () => {
    const club = await db.club.create({data:{name:name+' Schedule',hostId:host}});
    const event=await db.event.create({data:{clubId:club.id,title:'Workshop',location:'Hall',startsAt:new Date(Date.now()+86400000),flyerUrls:[]}});
    const path='/api/events/'+event.id;
    const read=async (who:string)=>(await (await call(who,'GET','/api/events')).json()).find((e:{id:string})=>e.id===event.id);
    try{
      for(const method of ['PATCH','DELETE']){
        expect((await call(student,method,path,{title:'No'})).status).toBe(403);
        expect((await call(other,method,path,{title:'No'})).status).toBe(404);
      }
      for(const body of [{clubId:club.id},{title:' '},{startsAt:'2000-01-01'},{}]){
        expect((await call(host,'PATCH',path,body)).status).toBe(400);
      }
      expect((await call(host,'PATCH',path,{title:'New title'})).status).toBe(200);
      expect((await call(admin,'PATCH',path,{location:'Studio'})).status).toBe(200);
      expect(await read(student)).toMatchObject({title:'New title',location:'Studio'});
      for(const action of ['save','register']){
        expect((await call(student,'POST',path+'/'+action,{enabled:true})).status).toBe(204);
      }
      expect((await call(host,'DELETE',path)).status).toBe(204);
      expect(await read(student)).toMatchObject({cancelledAt:expect.any(String),saved:true,registered:true});
      expect(await read(other)).toBeUndefined();
      expect((await call(admin,'PATCH',path,{title:'Too late'})).status).toBe(404);
      for(const action of ['save','register']){
        expect((await call(other,'POST',path+'/'+action,{enabled:true})).status).toBe(404);
        expect((await call(student,'POST',path+'/'+action,{enabled:false})).status).toBe(204);
      }
      expect(await read(student)).toBeUndefined();
    }finally{
      await db.event.delete({where:{id:event.id}});
      await db.student.deleteMany({where:{email:student+'@example.edu'}});
      await db.club.delete({where:{id:club.id}});
    }
  });
  it('keeps guest registrations separate and blocks anonymous management',async()=>{
    const e=await db.event.create({data:{title:name,startsAt:new Date(Date.now()+3600000),flyerUrls:[]}});
    try{
      const path='/api/events';
      const list=await fetch(base+path);
      const cookie=list.headers.get('set-cookie')!.split(';')[0]!;
      const find=async(cookie:string)=>(await (await fetch(base+path,{headers:{cookie}})).json()).find((row:any)=>row.id===e.id);
      for(const action of ['save','register']){
        expect((await fetch(base+path+'/'+e.id+'/'+action,{method:'POST',headers:{cookie,'Content-Type':'application/json'},body:'{"enabled":true}'})).status).toBe(204)
      }
      expect(await find(cookie)).toMatchObject({registered:true,saved:true});
      expect(await find('')).toMatchObject({registered:false,saved:false});
      expect(await find(cookie)).not.toHaveProperty('attendees');
      expect((await call('','POST','/clubs',{name})).status).toBe(401);
      expect((await call('','GET','/api/milestones')).status).toBe(401);
      expect((await call('','POST',path,{})).status).toBe(401);
    }finally{await db.event.delete({where:{id:e.id}})}
  });

  it('creates a private timetable without an image and guards concurrent saves', async()=>{
    const path='/api/timetable';
    expect((await call('','GET',path+'/slots')).status).toBe(401);
    const catalog=await (await call(student,'GET',path+'/slots')).json();
    const body={version:null,lessons:[...catalog.L1,...catalog.L2],window:{start:'08:00',end:'19:00',minimum:30}};
    try {
      expect((await call(student,'PATCH',path+'/schedule',body)).status).toBe(204);
      expect((await call(student,'PATCH',path+'/schedule',body)).status).toBe(409);
      expect((await call(student,'GET',path)).status).toBe(404);
      const saved=await (await call(student,'GET',path+'/schedule')).json();
      expect(saved.slots[0].start).toBe('09:40');
      expect(saved.lessons).toEqual(body.lessons);
    } finally { await call(student,'DELETE',path); }
  });
  it('restricts timetable images to their student owner',async()=>{
    const path='/api/timetable';
    expect((await call('','GET',path)).status).toBe(401);
    expect((await call(host,'GET',path)).status).toBe(403);
    const sharp=(await import('sharp')).default;
    const png=await sharp({create:{width:30,height:30,channels:3,background:'green'}}).png().toBuffer();
    const upload=(body:Buffer)=>fetch(base+path,{method:'POST',headers:{cookie:'test='+student,'Content-Type':'image/png'},body});
    expect((await upload(Buffer.from('bad'))).status).toBe(422);
    expect((await upload(png)).status).toBe(204);
    expect((await call(student,'GET',path)).headers.get('content-type')).toContain('image/png');
    const schedule=path+'/schedule';
    await db.$executeRaw`UPDATE "Timetable" SET "schedule"=NULL WHERE "userId"=${student}::uuid`;
    expect((await call(student,'POST',path+'/parse')).status).toBe(204);
    expect((await call(student,'POST',path+'/parse')).status).toBe(409);
    const draft=await (await call(student,'GET',schedule)).json();
    expect(draft.confirmed).toBe(false);
    expect(draft.slots).toEqual([]);
    const changes={version:draft.version,window:draft.window,lessons:[{day:'Mon',start:'09:00',end:'11:00',label:'Lab'}]};
    expect((await call(student,'PATCH',schedule,changes)).status).toBe(204);
    expect((await call(student,'PATCH',schedule,changes)).status).toBe(409);
    const saved=await (await call(student,'GET',schedule)).json();
    expect(saved.slots[0]).toEqual({day:'Mon',start:'08:00',end:'09:00',duration:60});
    const second=randomUUID();
    await db.user.create({data:{id:second,googleId:second,email:second+'@example.edu',name:'Second'}});
    try{expect((await call(second,'GET',path)).status).toBe(404);
    expect(await (await call(second,'GET',schedule)).json()).toBeNull()}
    finally{await db.user.delete({where:{id:second}})}
    expect((await call(student,'DELETE',path)).status).toBe(204);
    expect((await call(student,'GET',path)).status).toBe(404);
  });
  it('unassigns all clubs on demotion', async () => {
    await db.club.createMany({ data: [' A', ' B'].map(s => ({ name: name + s, hostId: host })) });
    expect((await call(admin, 'POST', '/admin/users/' + host + '/role', { role: 'STUDENT' })).status).toBe(204);
    expect(await db.club.count({ where: { hostId: host } })).toBe(0);
  });
});
