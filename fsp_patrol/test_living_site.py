"""Instrumented policy checks with generated signals only. No model downloads."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import numpy as np

from fsp_audio import yard_observations as yard
from fsp_patrol import living_site as ls, overlap


def window(phase, audio=(.01,.03,.05), image=(.05,.1,.8)):
    return dict(phase=phase,readings=[dict(audio=a,vision=v,audio_s=.1,vision_s=.2,
        pcm_sha256="a"*64,frame_sha256="b"*64) for a,v in zip(audio,image)])


def fixture(seed):
    inputs, truth = [], []
    for context, occupied, required in yard.schedule(seed):
        inputs.append(window(context,[.08 if b in occupied else .01 for b in range(3)],
                             [.8 if b in occupied else .05 for b in range(3)]))
        truth.append([required.get(b) for b in range(3)])
    return dict(seed=seed,windows=inputs), dict(seed=seed,windows=truth)


class LivingSite(unittest.TestCase):
    def setUp(self):
        self.fleet = dict(mean=np.array([-3.,-2.]),scale=np.ones(2))
        self.history = [window(i%2, (.9,.4,.1) if i%2 else (.1,.4,.9)) for i in range(4)]
        self.snapshot = ls.learn_normal("A",self.history)
        self.expected = ls.forecast("A",self.snapshot,0,self.fleet)
        self.heads = {k:dict(rank=np.array([0.,0.,0.,1.]),review=np.array([5.,0.,0.,0.,0.]))
                      for k in ("full","vision_only")}

    def test_independent_panels_and_matched_demand(self):
        self.assertFalse(set(yard.TRAIN)&set(yard.DEV))
        for seed in yard.TRAIN+yard.DEV:
            jobs = yard.schedule(seed)
            self.assertEqual([len(r) for _,_,r in jobs],[0,0,0,0,2,1,0])
            self.assertTrue(all(set(r).issubset(occupied) for _,occupied,r in jobs))
            self.assertEqual(len({p for p,_,_ in jobs[4:]}),1)

    def test_a_site_keeps_one_routine_and_another_site_does_not_copy_it(self):
        a, b = yard.site_routine(3), yard.site_routine(9)
        self.assertEqual(a, yard.site_routine(3))
        self.assertNotEqual(a, b)
        self.assertIn(a["machine_bay"], range(3))

    def test_ear_and_frame_reproducible_without_model(self):
        pcm, frame = yard.render(3,0,1,True,1.)
        self.assertEqual(pcm.shape,(80000,4))
        self.assertEqual(frame.shape,(384,640,3))
        again = yard.render(3,0,1,True,1.)
        self.assertTrue(np.array_equal(pcm,again[0]))
        self.assertTrue(np.array_equal(frame,again[1]))
        empty = yard.render(3,0,1,False,1.)
        self.assertFalse(np.array_equal(pcm,empty[0]))
        self.assertFalse(np.array_equal(frame,empty[1]))

    def test_memory_follows_phase_and_expiry_and_refuses_foreign_state(self):
        self.assertFalse(np.array_equal(self.expected,ls.forecast("A",self.snapshot,1,self.fleet)))
        expired = ls.forecast("A",self.snapshot,0,self.fleet,48*3600.)
        np.testing.assert_array_equal(expired,np.tile(self.fleet["mean"],(3,1)))
        with self.assertRaises(ValueError):
            ls.forecast("B",self.snapshot,0,self.fleet)
        with self.assertRaises(ValueError):
            ls.learn_normal("A",self.history+[window(0)])

    def test_mute_is_causal_and_hides_current_sound(self):
        def rank(arm,a):
            return ls.choose(arm,a,self.expected,self.fleet,self.heads)[0]
        x,y = [.9,.7,.001],[.001,.7,.9]
        self.assertNotEqual(rank("learned",x),rank("learned",y))
        for arm in ("muted","deaf","vision_only"):
            self.assertEqual(rank(arm,x),rank(arm,y))
        _,features,_,_ = ls.choose("deaf",x,self.expected,self.fleet,self.heads)
        self.assertTrue(np.all(features[:,[1,3]]==0))

    def test_camera_request_only_after_hearing_and_only_for_two_bays(self):
        calls = []
        def inspect(bay, at):
            calls.append((bay,at))
            return .9, .25
        decisions = ls.operate("learned",[.9,.8,.001],5.3,self.expected,self.fleet,self.heads,inspect)
        self.assertEqual(len(calls),2)
        self.assertEqual(len(set(b for b,t in calls)),2)
        self.assertNotIn(2,[b for b,t in calls])
        self.assertGreaterEqual(calls[0][1],5.3+ls.SLOT_S)
        self.assertGreaterEqual(calls[1][1],calls[0][1]+.25+ls.SLOT_S)
        self.assertGreaterEqual(decisions[1]["page"],decisions[0]["page"]+ls.OPERATOR_S)
        self.assertEqual(ls.evaluate(decisions,[.15,1.,None])["delivered"],2)
        with self.assertRaises(ValueError):
            ls.evaluate(decisions+decisions,[.15,1.,None])

    def test_visual_floor_and_latency_cannot_be_bypassed(self):
        for arm,value,delay in (("no_vision",.99,.1),("learned",.29,.1),("learned",.99,32.)):
            decisions = ls.operate(arm,[.9,.8,.001],5.3,self.expected,self.fleet,self.heads,
                                   lambda bay,at:(value,delay))
            self.assertEqual(ls.evaluate(decisions,[.5,.8,None])["delivered"],0)

    def test_case_labels_can_only_change_scoring(self):
        windows = self.history + [window(0)]*3
        def trace(answers):
            out = ls.simulate("A",windows,answers,self.snapshot,{0:self.expected},self.fleet,self.heads)
            return [out[name][arm]["trace"] for name in ls.BRANCHES for arm in ls.ARMS]
        self.assertEqual(trace([[1.,1.,None]]*7),trace([[None,None,None]]*7))

    def test_end_to_end_scoring_keeps_labels_out_of_fitted_state(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(yard,"TRAIN",(1,2)), patch.object(yard,"DEV",(3,4)):
            root = Path(tmp)
            sensors, truth = zip(*(fixture(i) for i in (1,2,3,4)))
            receipt = dict(schema=yard.SCHEMA,label="SIM",scope="development",sites=4,
                models=dict(generator=yard.sha(Path(yard.__file__).read_bytes()),device="CPUExecutionProvider"),
                observations=yard.write(root/"observations.json",sensors),answers=yard.write(root/"answers.json",truth))
            yard.write(root/"receipt.json",receipt)
            report = ls.run(root,root/"one")
            self.assertFalse(report["release"])
            self.assertEqual(report["arms"]["no_vision"]["both_delivered"],0)
            truth[-1]["windows"][4].reverse()
            receipt["answers"] = yard.write(root/"answers.json",truth)
            yard.write(root/"receipt.json",receipt)
            ls.run(root,root/"two")
            models = [json.loads((root/k/"frozen.json").read_text()) for k in ("one","two")]
            self.assertEqual(models[0]["heads"],models[1]["heads"])
            self.assertEqual(models[0]["fleet"],models[1]["fleet"])
            (root/"answers.json").write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError,"changed answers"):
                ls.load(root)


class LegacyOverlap(unittest.TestCase):
    def panel(self, pages):
        rows=[]
        for family in ("drone_watch","comms_stress","subghz","fence_walker","two_at_once","noise_only"):
            n = 0 if family=="noise_only" else 2 if family=="two_at_once" else 1
            rows.append(dict(seed=123, family=family, world="same", fleet=3, profile="sim",minutes=60,
                             hours=1.,cost=0.,decisions=0,agree_hand=0,busy=0,false_pages=0,
                             eyes=[30.]*n,pages=pages if n==2 else [None]*n))
        return overlap.index(rows)

    def test_both_evidence_is_not_both_delivered(self):
        ontime = self.panel([60.,60.])
        late = self.panel([60.,60.01])
        self.assertEqual(overlap.summarize(late)["both_seen"],1)
        self.assertEqual(overlap.summarize(late)["both_delivered"],0)
        self.assertEqual(overlap.compare(ontime,late)["both_delivered"]["wins"],1)
        with self.assertRaises(ValueError):
            self.panel([29.,None])
        late[123]["noise_only"]["world"]="other"
        with self.assertRaises(ValueError):
            overlap.compare(ontime,late)


if __name__=="__main__":
    unittest.main()
