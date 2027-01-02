jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/prisma",()=>({prisma:{
  user:{findMany:jest.fn().mockResolvedValue([
    {id:"admin",role:"ADMIN",phone:"+254700000001"},
    {id:"a",name:"Brendah"},{id:"b",name:"Jennifer"},
  ])},
  voiceRoutingConfig:{findUnique:jest.fn().mockResolvedValue({
    overflowUser:{id:"backup",role:"SUPERVISOR",isActive:true,phone:"+254700000002"}
  })},
  voiceAgentPresence:{findMany:jest.fn().mockResolvedValue([])},
  voiceAgentRoutingPreference:{findMany:jest.fn().mockResolvedValue([
    {userId:"a",routingEnabled:false},{userId:"b",routingEnabled:false},
  ])},
  voiceAgentCompliance:{findMany:jest.fn().mockResolvedValue([])},
  voiceCall:{findMany:jest.fn()},
}}));
import { prisma } from "@/lib/prisma";
import { getVoiceRouteTargets } from "@/lib/voice";
import { buildDialAttemptXml } from "@/lib/voiceIvr";

const original = process.env.BETECH_VOICE_ADMIN_NUMBER;
beforeAll(()=>{process.env.BETECH_VOICE_ADMIN_NUMBER="+254700000001";});
afterAll(()=>{
  if(original===undefined) delete process.env.BETECH_VOICE_ADMIN_NUMBER;
  else process.env.BETECH_VOICE_ADMIN_NUMBER=original;
});
const calls = prisma.voiceCall.findMany as jest.Mock;
test.each([
  [false,null,"answered"],
  [false,null,"connected"],
  [true,new Date(),"answered"],
])("admin rings before fallback after prior call (active %s, ended %s, %s)",async(isActive,endedAt,status)=>{
  calls.mockResolvedValueOnce([{id:"prior",assignedToId:"admin",status,isActive,endedAt}]);
  const route=await getVoiceRouteTargets(new Date("2027-01-04T08:30:00Z"));
  expect(calls).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({isActive:true,endedAt:null})}));
  expect(route.orderedTargets.map(t=>t.label)).toEqual(["ADMIN","OVERFLOW"]);
  const xml=buildDialAttemptXml({phoneNumbers:route.orderedTargets.flatMap(t=>t.dialValues)});
  expect(xml).toContain('sequential="true" phoneNumbers="+254700000001,+254700000002"');
});
test("a live call on admin routes straight to fallback",async()=>{
  calls.mockResolvedValueOnce([{id:"live",assignedToId:"admin",status:"answered",isActive:true,endedAt:null}]);
  const route=await getVoiceRouteTargets(new Date("2027-01-04T08:30:00Z"));
  expect(route.orderedTargets.map(t=>t.label)).toEqual(["OVERFLOW"]);
});
