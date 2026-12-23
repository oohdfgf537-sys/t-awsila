const fs = require("node:fs");
const {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails
} = require("@firebase/rules-unit-testing");
const {
  doc,
  setDoc,
  getDoc,
  getDocs,
  collection,
  query,
  where,
  deleteDoc,
  writeBatch,
  updateDoc,
  runTransaction,
  serverTimestamp,
  Timestamp
} = require("firebase/firestore");

const PROJECT_ID = "demo-ferrari-wallet-tests";
let testEnv;

const phoneUid = (hex) => "ferrari-phone-" + hex.repeat(64);
const driverId = phoneUid("a");
const customerId = phoneUid("b");
const adminId = phoneUid("c");
const staffId = phoneUid("d");
const admin2Id = phoneUid("e");
const otherId = phoneUid("f");

async function seed(dataByPath) {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    for (const [path, data] of Object.entries(dataByPath)) {
      await setDoc(doc(db, path), data);
    }
  });
}

function driverDb(uid = driverId) {
  return testEnv.authenticatedContext(uid, {firebase:{sign_in_provider:"custom"}}).firestore();
}

function staffChange(db, uid, {displayName="Named Supervisor",displayTitle="مشرف جايك",permissions=["applications","wallet","support"],role="supervisor",eventId="staff-change",actorUid=adminId,actorName="إدارة جايك"}={}) {
  const batch=writeBatch(db);
  batch.set(doc(db,"admins/"+uid),{role,displayName,displayTitle,permissions,lastStaffActionId:eventId});
  batch.set(doc(db,"staffActivity/"+eventId),{actorUid,actorName,actorTitle:"الإدارة الرئيسية",action:"staff_manage",targetId:uid,targetName:displayName,targetTitle:displayTitle,permissions,status:role,createdAt:serverTimestamp()});
  return batch.commit();
}

function staffReply(db, ticketId, eventId, actorUid, actorName, actorTitle, overrides={}) {
  const batch=writeBatch(db);
  const status="resolved";
  batch.update(doc(db,"supportTickets/"+ticketId),{reply:"Answer",status,updatedAt:serverTimestamp(),lastSupervisorActionId:eventId,replyAuthorName:actorName,replyAuthorTitle:actorTitle,...overrides});
  batch.set(doc(db,"supervisorActivity/"+eventId),{actorUid,actorName,actorTitle,action:"support_reply",ticketId,status,createdAt:serverTimestamp()});
  return batch.commit();
}

describe("FERRARI Firestore wallet and commission rules", function () {
  this.timeout(20000);

  before(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: fs.readFileSync("firestore.rules", "utf8")
      }
    });
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
  });

  after(async () => {
    if (testEnv) await testEnv.cleanup();
  });

  it("allows an approved driver to request a top-up of 30 LYD", async () => {
    await seed({
      [`users/${driverId}`]: { role: "driver", approved: true, walletBalanceMinor: 0 }
    });

    const db = driverDb();
    await assertSucceeds(setDoc(doc(db, "walletTopups/topup-30"), {
      driverId,
      driverEmail: "driver@example.test",
      amountMinor: 3000,
      status: "pending",
      createdAt: serverTimestamp()
    }));
  });

  it("rejects a top-up below 30 LYD", async () => {
    await seed({
      [`users/${driverId}`]: { role: "driver", approved: true, walletBalanceMinor: 0 }
    });

    const db = driverDb();
    await assertFails(setDoc(doc(db, "walletTopups/topup-small"), {
      driverId,
      driverEmail: "driver@example.test",
      amountMinor: 2999,
      status: "pending",
      createdAt: serverTimestamp()
    }));
  });

  it("rejects top-up requests from a user who is not an approved driver", async () => {
    await seed({
      [`users/${customerId}`]: { role: "customer", approved: false }
    });

    const db = driverDb(customerId);
    await assertFails(setDoc(doc(db, "walletTopups/customer-topup"), {
      driverId: customerId,
      driverEmail: "customer@example.test",
      amountMinor: 3000,
      status: "pending",
      createdAt: serverTimestamp()
    }));
  });

  it("allows the driver to read their own top-up but not another driver's", async () => {
    await seed({
      [`users/${driverId}`]: { role: "driver", approved: true },
      [`walletTopups/own`]: { driverId, amountMinor: 3000, status: "pending" },
      [`walletTopups/other`]: { driverId: "driver-2", amountMinor: 3000, status: "pending" }
    });

    const db = driverDb();
    await assertSucceeds(getDoc(doc(db, "walletTopups/own")));
    await assertFails(getDoc(doc(db, "walletTopups/other")));
  });

  it("atomically completes a ride and deducts exactly 10% commission once", async () => {
    await seed({
      [`users/${driverId}`]: {
        role: "driver",
        approved: true,
        walletBalanceMinor: 1000
      },
      "rides/ride-1": {
        customerId,
        driverId,
        status: "accepted",
        rideStarted: true,
        price: 20
      }
    });

    const db = driverDb();
    const rideRef = doc(db, "rides/ride-1");
    const userRef = doc(db, `users/${driverId}`);
    const ledgerRef = doc(db, "commissionTransactions/ride-1");

    await assertSucceeds(runTransaction(db, async (tx) => {
      const rideSnap = await tx.get(rideRef);
      const userSnap = await tx.get(userRef);
      const ledgerSnap = await tx.get(ledgerRef);
      if (ledgerSnap.exists()) throw new Error("Unexpected existing ledger");
      if (!rideSnap.exists() || !userSnap.exists()) throw new Error("Seed data missing");

      const balanceBeforeMinor = userSnap.data().walletBalanceMinor;
      const fareMinor = Math.round(rideSnap.data().price * 100);
      const commissionMinor = Math.round(fareMinor / 10);
      const balanceAfterMinor = balanceBeforeMinor - commissionMinor;

      tx.update(rideRef, { status: "completed" });
      tx.update(userRef, {
        walletBalanceMinor: balanceAfterMinor,
        lastCommissionRideId: "ride-1"
      });
      tx.set(ledgerRef, {
        rideId: "ride-1",
        driverId,
        customerId,
        fareMinor,
        commissionMinor,
        rateBasisPoints: 1000,
        balanceBeforeMinor,
        balanceAfterMinor,
        createdAt: serverTimestamp()
      });
    }));

    const result = await getDoc(userRef);
    if (result.data().walletBalanceMinor !== 800) {
      throw new Error("Expected wallet balance to be 800 minor units");
    }

    await assertFails(updateDoc(userRef, {
      walletBalanceMinor: 600,
      lastCommissionRideId: "ride-1"
    }));
  });

  it("blocks a driver at the 30 LYD debt limit from accepting a ride", async () => {
    await seed({
      [`users/${driverId}`]: {
        role: "driver",
        approved: true,
        driverAccepting: true,
        walletBalanceMinor: -3000
      },
      "rides/ride-pending": {
        customerId,
        status: "pending",
        distance: 2,
        price: 10
      }
    });

    const db = driverDb();
    await assertFails(updateDoc(doc(db, "rides/ride-pending"), {
      status: "accepted",
      driverId,
      driverName: "Test Driver",
      vehicleType: "economical",
      driverPhone: "000000000",
      driverPhotoURL: ""
    }));
  });

  it("does not allow a driver to edit or delete a commission ledger entry", async () => {
    await seed({
      [`users/${driverId}`]: { role: "driver", approved: true },
      "commissionTransactions/old-ride": {
        driverId,
        rideId: "old-ride",
        fareMinor: 1000,
        commissionMinor: 100
      }
    });

    const db = driverDb();
    await assertFails(updateDoc(doc(db, "commissionTransactions/old-ride"), {
      commissionMinor: 1
    }));
    await assertFails(deleteDoc(doc(db, "commissionTransactions/old-ride")));
  });

  it("rejects initial wallet credit and self approval", async () => {
    const db = driverDb(customerId);
    const ref = doc(db, "users/" + customerId);
    await assertFails(setDoc(ref, {role:"customer", approved:false, walletBalanceMinor:3000}));
    await assertFails(setDoc(ref, {role:"customer", approved:true}));
    await assertSucceeds(setDoc(ref, {role:"customer", approved:false, walletBalanceMinor:0}));
  });

  it("allows an admin to approve a top-up atomically and rejects duplicate ledger creation", async () => {
    await seed({
      ["admins/" + adminId]: {role:"admin"},
      ["users/" + driverId]: {role:"driver", approved:true, walletBalanceMinor:-100},
      "walletTopups/topup-admin": {driverId, amountMinor:3000, status:"pending"}
    });
    const db = driverDb(adminId);
    const topup = doc(db,"walletTopups/topup-admin");
    const user = doc(db,"users/" + driverId);
    const ledger = doc(db,"walletTransactions/topup-admin");
    const data = {topupId:"topup-admin",driverId,type:"topup",amountMinor:3000,balanceBeforeMinor:-100,balanceAfterMinor:2900,createdAt:serverTimestamp()};
    const wrong = writeBatch(db);
    wrong.update(topup,{status:"approved",reviewedBy:adminId,reviewedAt:serverTimestamp(),reviewAuditVersion:1});
    wrong.update(user,{walletBalanceMinor:5900,lastWalletTopupId:"topup-admin"});
    wrong.set(ledger,{...data,amountMinor:6000,balanceAfterMinor:5900});
    await assertFails(wrong.commit());
    const batch = writeBatch(db);
    batch.update(topup,{status:"approved",reviewedBy:adminId,reviewedAt:serverTimestamp(),reviewAuditVersion:1});
    batch.update(user,{walletBalanceMinor:2900,lastWalletTopupId:"topup-admin"});
    batch.set(ledger,data);
    await assertSucceeds(batch.commit());
    await assertFails(updateDoc(user,{walletBalanceMinor:5900}));
    await assertFails(updateDoc(topup,{status:"pending"}));
    const repeat = writeBatch(db);
    repeat.update(user,{walletBalanceMinor:5900});
    repeat.set(ledger,{...data,balanceBeforeMinor:2900,balanceAfterMinor:5900});
    await assertFails(repeat.commit());
    if ((await getDoc(user)).data().walletBalanceMinor !== 2900) throw new Error("Unexpected balance");
  });
  it("rounds 10.15 LYD to 1.02 commission and permits negative settlement", async () => {
    await seed({
      ["users/"+driverId]: {role:"driver",approved:true,walletBalanceMinor:100},
      "rides/rounding": {customerId,driverId,status:"accepted",rideStarted:true,price:10.15}
    });
    const db=driverDb(), ride=doc(db,"rides/rounding"), user=doc(db,"users/"+driverId), ledger=doc(db,"commissionTransactions/rounding");
    await assertSucceeds(runTransaction(db,async tx=>{
      await tx.get(ride); await tx.get(user); await tx.get(ledger);
      tx.update(ride,{status:"completed"});
      tx.update(user,{walletBalanceMinor:-2,lastCommissionRideId:"rounding"});
      tx.set(ledger,{rideId:"rounding",driverId,customerId,fareMinor:1015,commissionMinor:102,rateBasisPoints:1000,balanceBeforeMinor:100,balanceAfterMinor:-2,createdAt:serverTimestamp()});
    }));
    if ((await getDoc(user)).data().walletBalanceMinor!==-2) throw new Error("Incorrect balance");
  });
  it("validates all three vehicle tariffs and rejects manipulated fares", async () => {
    const db=driverDb(customerId);
    for (const [carType,price] of [["standard",8],["comfort",10],["family",12]]) {
      const ride={customerId,status:"pending",distance:2,carType,price};
      await assertSucceeds(setDoc(doc(db,"rides/fare-"+carType),ride));
      await assertFails(setDoc(doc(db,"rides/cheap-"+carType),{...ride,price:0}));
    }
    await assertFails(setDoc(doc(db,"rides/unknown-car"),{customerId,status:"pending",distance:2,carType:"unknown",price:8}));
  });

  it("protects support ticket ownership and admin replies", async () => {
    await seed({["admins/"+adminId]:{role:"admin"}});
    const db=driverDb(customerId), ref=doc(db,"supportTickets/test");
    await assertSucceeds(setDoc(ref,{ownerId:customerId,subject:"Test",message:"Help",rideId:"",status:"pending",createdAt:serverTimestamp()}));
    await assertSucceeds(getDoc(ref));
    await assertFails(getDoc(doc(driverDb(),"supportTickets/test")));
    await assertFails(updateDoc(ref,{reply:"fake",status:"resolved",updatedAt:serverTimestamp()}));
    const admin=driverDb(adminId);
    await assertFails(updateDoc(doc(admin,"supportTickets/test"),{reply:"Answer",status:"resolved",updatedAt:serverTimestamp()}));
    await assertSucceeds(staffReply(admin,"test","admin-reply",adminId,"إدارة جايك","الإدارة الرئيسية"));
    const saved=(await getDoc(ref)).data();
    if(saved.replyAuthorName!=="إدارة جايك"||saved.replyAuthorTitle!=="الإدارة الرئيسية")throw Error("Missing verified identity");
    await assertFails(getDoc(doc(db,"supervisorActivity/admin-reply")));
    await assertFails(staffReply(admin,"test","forged-admin-reply",adminId,"Other identity","الإدارة الرئيسية"));
    await assertFails(deleteDoc(doc(driverDb(adminId),"supportTickets/test")));
  });
  it("rejects forged ticket owners and unrelated rides", async () => {
    await seed({"rides/other":{customerId:"other",driverId:"other-driver"}});
    const db=driverDb(customerId);
    const ticket={ownerId:customerId,subject:"Test",message:"Help",rideId:"",status:"pending",createdAt:serverTimestamp()};
    await assertFails(setDoc(doc(db,"supportTickets/forged"),{...ticket,ownerId:driverId}));
    await assertFails(setDoc(doc(db,"supportTickets/unrelated"),{...ticket,rideId:"other"}));
  });
  it("restricts supervisors to delegated tasks and protects administrator accounts", async () => {
    await seed({
      ["admins/"+adminId]:{role:"admin"},
      ["users/"+staffId]:{role:"customer"},
      "users/other":{role:"driver",approved:true,walletBalanceMinor:0},
      "driverApplications/other":{status:"pending"},
      "walletTopups/other":{driverId:"other",status:"pending",amountMinor:3000},
      "supportTickets/other":{ownerId:"other",status:"pending"},
      "commissionTransactions/other":{driverId:"other"}
    });
    const admin=driverDb(adminId), staff=driverDb(staffId);
    const ref=doc(admin,"admins/"+staffId);
    await assertFails(setDoc(ref,{role:"supervisor",permissions:["applications","wallet","support"]}));
    await assertFails(setDoc(ref,{role:"supervisor",permissions:["applications","wallet","support"],displayName:"Named Supervisor",displayTitle:"مشرف جايك"}));
    await assertSucceeds(staffChange(admin,staffId,{displayTitle:"سوبر فايزر",eventId:"create-staff"}));
    for(const path of ["driverApplications/other","walletTopups/other","supportTickets/other"]) await assertSucceeds(getDoc(doc(staff,path)));
    for(const path of ["driverApplications/other","walletTopups/other"]) await assertFails(updateDoc(doc(staff,path),{status:"approved"}));
    await assertFails(updateDoc(doc(staff,"users/other"),{walletBalanceMinor:3000}));
    await assertFails(getDoc(doc(staff,"users/other")));
    await assertFails(getDoc(doc(staff,"commissionTransactions/other")));
    await assertFails(setDoc(doc(staff,"admins/"+staffId),{role:"admin"}));
    await assertFails(setDoc(doc(staff,"admins/new"),{role:"supervisor",permissions:["support"]}));
    await assertFails(deleteDoc(doc(admin,"admins/"+adminId)));
    await assertFails(updateDoc(doc(staff,"supportTickets/other"),{reply:"Answer",status:"resolved",updatedAt:serverTimestamp()}));
    await assertSucceeds(staffReply(staff,"other","audit-1",staffId,"Named Supervisor","سوبر فايزر"));
    await assertFails(staffReply(staff,"other","fake-name",staffId,"إدارة جايك","الإدارة الرئيسية"));
    await assertFails(staffReply(staff,"other","fake-title",staffId,"Named Supervisor","مبرمج جايك"));
    await assertFails(staffReply(staff,"other","fake-uid",adminId,"Named Supervisor","سوبر فايزر"));
    await assertFails(staffReply(staff,"other","fake-public",staffId,"Named Supervisor","سوبر فايزر",{replyAuthorName:"إدارة جايك"}));
    await assertFails(staffReply(staff,"other","audit-1",staffId,"Named Supervisor","سوبر فايزر"));
    await assertFails(staffChange(admin,staffId,{displayName:"إدارة جايك",eventId:"imposter"}));
    await assertFails(staffChange(admin,staffId,{displayTitle:"الإدارة الرئيسية",eventId:"forged-title"}));
    await assertFails(staffChange(admin,staffId,{permissions:["admin"],eventId:"forged-permission"}));
    await assertFails(staffChange(staff,staffId,{eventId:"self-promote"}));
    await assertFails(updateDoc(doc(staff,"admins/"+staffId),{displayName:"Imposter"}));
    await assertSucceeds(staffChange(admin,staffId,{displayName:"Renamed Supervisor",displayTitle:"الدعم الفني",eventId:"rename-staff"}));
    if((await getDoc(doc(admin,"supportTickets/other"))).data().replyAuthorName!=="Named Supervisor")throw Error("Historical public identity changed");
    await assertFails(updateDoc(doc(admin,"staffActivity/create-staff"),{targetName:"Fake"}));
    await assertFails(deleteDoc(doc(admin,"staffActivity/create-staff")));
    if((await getDoc(doc(admin,"supervisorActivity/audit-1"))).data().actorName!=="Named Supervisor")throw Error("Historical identity changed");
    await assertFails(updateDoc(doc(admin,"supervisorActivity/audit-1"),{actorName:"Forged"}));
    await assertFails(deleteDoc(doc(admin,"supervisorActivity/audit-1")));
    await assertFails(getDoc(doc(staff,"supervisorActivity/audit-1")));
    const forged=writeBatch(staff);
    forged.update(doc(staff,"supportTickets/other"),{reply:"Forged",status:"resolved",updatedAt:serverTimestamp(),lastSupervisorActionId:"audit-2"});
    forged.set(doc(staff,"supervisorActivity/audit-2"),{actorUid:staffId,actorName:"Named Supervisor",action:"support_reply",ticketId:"other",status:"resolved",createdAt:serverTimestamp()});
    await assertFails(forged.commit());
    await assertFails(setDoc(doc(staff,"supervisorActivity/audit-3"),{actorUid:staffId,actorName:"Renamed Supervisor",action:"support_reply",ticketId:"other",status:"resolved",createdAt:serverTimestamp()}));
    await assertSucceeds(staffChange(admin,staffId,{displayName:"Renamed Supervisor",displayTitle:"الدعم الفني",permissions:["support"],eventId:"restrict-staff"}));
    await assertFails(getDoc(doc(staff,"walletTopups/other")));
    await assertFails(deleteDoc(ref));
    await assertSucceeds(staffChange(admin,staffId,{displayName:"Renamed Supervisor",displayTitle:"الدعم الفني",permissions:[],role:"revoked",eventId:"revoke-staff"}));
    await assertFails(getDoc(doc(staff,"supportTickets/other")));
    await assertFails(staffReply(staff,"other","after-revocation",staffId,"Renamed Supervisor","الدعم الفني"));
    await assertSucceeds(staffChange(admin,staffId,{displayName:"Reinstated Supervisor",displayTitle:"مبرمج جايك",permissions:["support"],eventId:"reinstate-staff"}));
    await assertFails(staffReply(staff,"other","after-reinstatement",staffId,"Reinstated Supervisor","مبرمج جايك"));
    await seed({"supportTickets/new-after-reinstatement":{ownerId:customerId,status:"pending"}});
    await assertSucceeds(staffReply(staff,"new-after-reinstatement","new-after-reinstatement",staffId,"Reinstated Supervisor","مبرمج جايك"));
  });

  it("requires authenticated financial reviewer and preserves balances", async () => {
    await seed({["admins/"+adminId]:{role:"admin"},["admins/"+admin2Id]:{role:"admin"},["users/"+driverId]:{role:"driver",approved:true,walletBalanceMinor:1000},"walletTopups/reject-me":{driverId,amountMinor:3000,status:"pending"}});
    const admin=driverDb(adminId),ref=doc(admin,"walletTopups/reject-me");
    await assertFails(updateDoc(ref,{status:"rejected",reviewedBy:admin2Id,reviewedAt:serverTimestamp(),reviewAuditVersion:1}));
    await assertFails(updateDoc(ref,{status:"rejected"}));
    await assertSucceeds(updateDoc(ref,{status:"rejected",reviewedBy:adminId,reviewedAt:serverTimestamp(),reviewAuditVersion:1}));
    if((await getDoc(doc(admin,"users/"+driverId))).data().walletBalanceMinor!==1000)throw Error("Unexpected balance change");
    await assertFails(updateDoc(ref,{reviewedBy:admin2Id}));
  });

  it("requires immutable audit for driver approval and verifies application reviewer", async () => {
    await seed({["admins/"+adminId]:{role:"admin"},["users/"+driverId]:{role:"customer",approved:false,walletBalanceMinor:0},["driverApplications/"+driverId]:{status:"pending"}});
    const admin=driverDb(adminId),account=doc(admin,"users/"+driverId),app=doc(admin,"driverApplications/"+driverId);
    await assertFails(updateDoc(account,{role:"driver",approved:true}));
    await assertFails(updateDoc(app,{status:"approved",reviewedAt:serverTimestamp(),reviewedBy:staffId,reviewAuditVersion:1}));
    const batch=writeBatch(admin);
    batch.update(account,{role:"driver",approved:true,lastStaffActionId:"driver-approved"});
    batch.set(doc(admin,"staffActivity/driver-approved"),{actorUid:adminId,actorName:"إدارة جايك",actorTitle:"الإدارة الرئيسية",action:"driver_status",targetId:driverId,targetName:"",targetTitle:"",permissions:[],status:true,createdAt:serverTimestamp()});
    batch.update(app,{status:"approved",reviewedAt:serverTimestamp(),reviewedBy:adminId,reviewAuditVersion:1});
    await assertSucceeds(batch.commit());
    await assertFails(updateDoc(account,{approved:false,lastStaffActionId:"driver-approved"}));
    await assertFails(deleteDoc(doc(admin,"staffActivity/driver-approved")));
    await assertFails(updateDoc(app,{reviewedBy:staffId}));
    await assertFails(getDoc(doc(driverDb(),"staffActivity/driver-approved")));
  });

  it("keeps phone-only authentication restrictions", async () => {
    await seed({["users/"+driverId]: {role:"driver",approved:true,walletBalanceMinor:5000}});
    const wrongProvider=testEnv.authenticatedContext(driverId,{firebase:{sign_in_provider:"password"}}).firestore();
    await assertFails(getDoc(doc(wrongProvider,"users/"+driverId)));
    const wrongUid=testEnv.authenticatedContext("ordinary-user",{firebase:{sign_in_provider:"custom"}}).firestore();
    await assertFails(getDoc(doc(wrongUid,"users/ordinary-user")));
    await assertSucceeds(getDoc(doc(driverDb(),"users/"+driverId)));
  });
  it("allows one withdrawal request, reserves exactly once, and records manual payment", async () => {
    await seed({
      ["users/"+driverId]: {role:"driver", approved:true, walletBalanceMinor:5000},
      ["users/"+customerId]: {role:"customer", approved:false, walletBalanceMinor:5000},
      ["admins/"+adminId]: {role:"admin"},
      ["admins/"+admin2Id]: {role:"admin"}
    });
    const driver=driverDb(), admin=driverDb(adminId);
    const request=(id,amount,db=driver,uid=driverId)=>{
      const batch=writeBatch(db);
      batch.set(doc(db,"walletWithdrawals/"+id),{driverId:uid,amountMinor:amount,status:"pending",createdAt:serverTimestamp()});
      batch.set(doc(db,"walletWithdrawalActive/"+uid),{requestId:id});
      return batch.commit();
    };
    await assertFails(request("too-much",5001));
    await assertFails(request("negative",-1));
    await assertFails(request("customer",100,driverDb(customerId),customerId));
    await assertSucceeds(request("withdraw-1",3000));
    await assertFails(request("duplicate",100));
    const user=doc(admin,"users/"+driverId), req=doc(admin,"walletWithdrawals/withdraw-1");
    await assertFails(getDoc(doc(driverDb(otherId),"walletWithdrawals/withdraw-1")));
    await assertFails(updateDoc(doc(driver,"walletWithdrawals/withdraw-1"),{status:"paid"}));
    await assertFails(updateDoc(req,{status:"reserved",reviewedAt:serverTimestamp(),reviewedBy:adminId,balanceBeforeMinor:5000,balanceAfterMinor:2000}));
    const reserve=(after)=>{
      const batch=writeBatch(admin);
      batch.update(user,{walletBalanceMinor:after,lastWalletWithdrawalId:"withdraw-1"});
      batch.update(req,{status:"reserved",reviewedAt:serverTimestamp(),reviewedBy:adminId,balanceBeforeMinor:5000,balanceAfterMinor:after});
      return batch.commit();
    };
    await assertFails(reserve(1000));
    await assertSucceeds(reserve(2000));
    await assertFails(reserve(2000));
    await assertFails(request("duplicate-2",100));
    await assertFails(updateDoc(doc(driverDb(admin2Id),"walletWithdrawals/withdraw-1"),{status:"paid",paidAt:serverTimestamp(),paymentReference:"other-admin"}));
    await assertSucceeds(updateDoc(req,{status:"paid",paidAt:serverTimestamp(),paymentReference:"receipt-1"}));
    await assertFails(updateDoc(req,{status:"paid",paidAt:serverTimestamp(),paymentReference:"receipt-2"}));
    if((await getDoc(user)).data().walletBalanceMinor!==2000)throw Error("Incorrect balance after refund");
    await assertSucceeds(request("next",100));
    await assertSucceeds(updateDoc(doc(admin,"walletWithdrawals/next"),{status:"rejected",reviewedAt:serverTimestamp(),reviewedBy:adminId,reason:"No receipt"}));
    await assertSucceeds(request("after-rejection",100));
  });
  it("rejects withdrawal reservation when commissions reduced the available balance", async () => {
    await seed({
      ["users/"+driverId]: {role:"driver", approved:true, walletBalanceMinor:100},
      ["admins/"+adminId]: {role:"admin"},
      "walletWithdrawals/pending":{driverId,amountMinor:500,status:"pending"},
      ["walletWithdrawalActive/"+driverId]:{requestId:"pending"}
    });
    const admin=driverDb(adminId), batch=writeBatch(admin);
    batch.update(doc(admin,"users/"+driverId),{walletBalanceMinor:-400,lastWalletWithdrawalId:"pending"});
    batch.update(doc(admin,"walletWithdrawals/pending"),{status:"reserved",reviewedAt:serverTimestamp(),reviewedBy:adminId,balanceBeforeMinor:100,balanceAfterMinor:-400});
    await assertFails(batch.commit());
  });

  it("reverses a credited topup atomically once by an admin only",async()=>{
    await seed({
      ["admins/"+adminId]:{role:"admin"},
      ["admins/"+staffId]:{role:"supervisor",permissions:["wallet"]},
      ["users/"+driverId]:{role:"driver",approved:true,walletBalanceMinor:7000},
      ["users/"+otherId]:{role:"driver",approved:true,walletBalanceMinor:7000},
      "walletTransactions/reversal-30":{topupId:"reversal-30",type:"topup",driverId,amountMinor:3000,balanceBeforeMinor:4000,balanceAfterMinor:7000},
      "walletTopups/reversal-30":{driverId,amountMinor:3000,status:"approved"}
    });
    const admin=driverDb(adminId);
    const user=doc(admin,"users/"+driverId), rev=doc(admin,"walletReversals/reversal-30");
    const data={driverId,amountMinor:3000,balanceBeforeMinor:7000,balanceAfterMinor:4000,reason:"Mistaken topup",createdAt:serverTimestamp(),adminId};
    const reverse=(db,uid=driverId,fields={})=>{
      const batch=writeBatch(db), value={...data,...fields};
      batch.update(doc(db,"users/"+uid),{walletBalanceMinor:value.balanceAfterMinor,lastWalletReversalId:"reversal-30"});
      batch.set(doc(db,"walletReversals/reversal-30"),value);
      return batch.commit();
    };
    await assertSucceeds(getDoc(rev)); // admin can check that a reversal does not exist
    await assertFails(setDoc(rev,data));
    await assertFails(updateDoc(user,{walletBalanceMinor:4000,lastWalletReversalId:"reversal-30"}));
    await assertFails(updateDoc(user,{lastWalletReversalId:"reversal-30"}));
    await assertFails(reverse(driverDb(),driverId,{adminId:driverId}));
    await assertFails(reverse(driverDb(staffId),driverId,{adminId:staffId}));
    await assertFails(reverse(admin,driverId,{amountMinor:4000,balanceAfterMinor:3000}));
    await assertFails(reverse(admin,otherId,{driverId:otherId}));
    await assertFails(reverse(admin,driverId,{reason:""}));
    await assertFails(reverse(admin,driverId,{balanceBeforeMinor:8000,balanceAfterMinor:5000}));
    await assertSucceeds(reverse(admin));
    if((await getDoc(user)).data().walletBalanceMinor!==4000)throw Error("Incorrect reversed balance");
    await assertSucceeds(getDoc(doc(driverDb(),"walletReversals/reversal-30")));
    await assertFails(getDoc(doc(driverDb(otherId),"walletReversals/reversal-30")));
    await assertFails(reverse(admin,driverId,{balanceBeforeMinor:4000,balanceAfterMinor:1000}));
    await assertFails(updateDoc(rev,{reason:"Edited"}));
    await assertFails(deleteDoc(rev));
    if((await getDoc(user)).data().walletBalanceMinor!==4000)throw Error("Repeated reversal changed balance");
    if((await getDoc(doc(admin,"walletTransactions/reversal-30"))).data().amountMinor!==3000)throw Error("Original transaction changed");
  });

  it("preserves the existing exact correction when credit was consumed",async()=>{
    await seed({
      ["admins/"+adminId]:{role:"admin"},
      ["users/"+driverId]:{role:"driver",approved:true,walletBalanceMinor:1000},
      "walletTransactions/reversal-used":{topupId:"reversal-used",type:"topup",driverId,amountMinor:3000},
      "walletTopups/reversal-used":{driverId,amountMinor:3000,status:"approved"}
    });
    const admin=driverDb(adminId), batch=writeBatch(admin);
    batch.update(doc(admin,"users/"+driverId),{walletBalanceMinor:-2000,lastWalletReversalId:"reversal-used"});
    batch.set(doc(admin,"walletReversals/reversal-used"),{driverId,amountMinor:3000,balanceBeforeMinor:1000,balanceAfterMinor:-2000,reason:"Correction",adminId,createdAt:serverTimestamp()});
    await assertSucceeds(batch.commit());
    if((await getDoc(doc(admin,"users/"+driverId))).data().walletBalanceMinor!==-2000)throw Error("Incorrect correction");
  });
  it("locks closed chats for both sides, preserves previous reply and records the actual closer", async()=>{
    const oldTime=Timestamp.fromMillis(Date.now()-120000);
    await seed({
      ["admins/"+adminId]:{role:"admin"},
      ["admins/"+staffId]:{role:"supervisor",permissions:["support"],displayName:"Verified Staff",displayTitle:"الدعم الفني"},
      "supportTickets/chat":{ownerId:driverId,subject:"Help",message:"First",status:"processing",reply:"Old reply",replyAuthorName:"Original",replyAuthorTitle:"مشرف جايك",updatedAt:oldTime}
    });
    const owner=driverDb(), staff=driverDb(staffId), admin=driverDb(adminId);
    const writeMessage=(db,id,role,name,title)=>setDoc(doc(db,"supportTickets/chat/messages/"+id),{text:"Test reply",senderRole:role,senderName:name,senderTitle:title,createdAt:serverTimestamp()});
    await assertSucceeds(writeMessage(owner,"1","owner","صاحب الشكوى",""));
    await assertSucceeds(writeMessage(staff,"2","staff","Verified Staff","الدعم الفني"));
    await assertFails(writeMessage(owner,"fake","staff","إدارة جايك","الإدارة الرئيسية"));
    await assertFails(writeMessage(driverDb(customerId),"intruder","owner","صاحب الشكوى",""));
    const close=(db,actorUid,actorName,actorTitle,id="close-1",withMessage=false)=>{
      const batch=writeBatch(db);
      batch.update(doc(db,"supportTickets/chat"),{status:"resolved",closedAt:serverTimestamp(),closedByName:actorName,closedByTitle:actorTitle,lastSupervisorActionId:id});
      batch.set(doc(db,"supervisorActivity/"+id),{actorUid,actorName,actorTitle,action:"support_close",ticketId:"chat",status:"resolved",createdAt:serverTimestamp()});
      if(withMessage)batch.set(doc(db,"supportTickets/chat/messages/last"),{text:"After close",senderRole:"staff",senderName:actorName,senderTitle:actorTitle,createdAt:serverTimestamp()});
      return batch.commit();
    };
    await assertFails(close(owner,driverId,"صاحب الشكوى",""));
    await assertFails(close(staff,staffId,"إدارة جايك","الإدارة الرئيسية"));
    await assertFails(close(staff,staffId,"Verified Staff","الدعم الفني","race",true));
    await assertSucceeds(close(staff,staffId,"Verified Staff","الدعم الفني"));
    const saved=(await getDoc(doc(owner,"supportTickets/chat"))).data();
    if(saved.replyAuthorName!=="Original"||saved.updatedAt.toMillis()!==oldTime.toMillis()||saved.closedByName!=="Verified Staff")throw Error("Changed historical identity");
    await assertSucceeds(getDoc(doc(owner,"supportTickets/chat/messages/1")));
    await assertFails(getDoc(doc(driverDb(otherId),"supportTickets/chat/messages/1")));
    await assertFails(writeMessage(owner,"3","owner","صاحب الشكوى",""));
    await assertFails(writeMessage(admin,"4","staff","إدارة جايك","الإدارة الرئيسية"));
    await assertFails(close(admin,adminId,"إدارة جايك","الإدارة الرئيسية","reclose"));
    await assertFails(staffReply(admin,"chat","reopen",adminId,"إدارة جايك","الإدارة الرئيسية",{status:"processing"}));
    await assertFails(updateDoc(doc(admin,"supervisorActivity/close-1"),{actorName:"Fake"}));
  });

  it("allows only an audited main-admin ban or release and preserves balances and approval",async()=>{
    await seed({
      ["admins/"+adminId]:{role:"admin"},["admins/"+staffId]:{role:"supervisor",permissions:["support"]},
      ["users/"+driverId]:{role:"driver",approved:true,driverAccepting:true,walletBalanceMinor:5000},
      ["users/"+customerId]:{role:"customer",approved:false}
    });
    const admin=driverDb(adminId),driver=driverDb(), staff=driverDb(staffId);
    const ref=doc(admin,"users/"+driverId);
    const ban=(db,days,id,overrides={},target=driverId)=>{
      const batch=writeBatch(db);
      batch.update(doc(db,"users/"+target),{driverBanDays:days,driverBanStartedAt:serverTimestamp(),driverBanReason:"Test reason",lastDriverBanEventId:id,driverAccepting:false});
      batch.set(doc(db,"driverBanEvents/"+id),{driverId:target,actorUid:adminId,actorName:"إدارة جايك",actorTitle:"الإدارة الرئيسية",action:days===0?"unban":"ban",days,reason:"Test reason",createdAt:serverTimestamp(),...overrides});
      return batch.commit();
    };
    await assertFails(ban(driver,7,"self"));await assertFails(ban(staff,7,"staff",{actorUid:staffId}));
    await assertFails(updateDoc(ref,{driverBanDays:7}));
    await assertFails(ban(admin,2,"bad-days"));await assertFails(ban(admin,7,"bad-name",{actorName:"Fake"}));
    await assertFails(ban(admin,7,"bad-reason",{reason:""}));await assertFails(ban(admin,7,"bad-target",{},customerId));
    for(const days of [1,7,30,-1]){
      await assertSucceeds(ban(admin,days,"ban-"+days));
      await assertFails(updateDoc(doc(driver,"users/"+driverId),{driverAccepting:true}));
      await assertFails(updateDoc(ref,{driverAccepting:true}));
      await assertFails(updateDoc(doc(driver,"users/"+driverId),{driverBanDays:0}));
      await assertFails(setDoc(doc(driver,"driverPresence/"+driverId),{lat:32,lng:13,available:true,updatedAt:serverTimestamp()}));
    }
    await assertFails(updateDoc(doc(admin,"driverBanEvents/ban-7"),{reason:"Altered"}));
    await assertFails(deleteDoc(doc(admin,"driverBanEvents/ban-7")));
    await assertFails(getDoc(doc(driver,"driverBanEvents/ban-7")));
    await assertSucceeds(ban(admin,0,"release"));
    await assertSucceeds(updateDoc(doc(driver,"users/"+driverId),{driverAccepting:true}));
    const d=(await getDoc(ref)).data();if(d.walletBalanceMinor!==5000||d.approved!==true)throw Error("Ban altered approval or money");
  });

  it("uses server time for temporary bans, blocks new rides and permits an ongoing ride",async()=>{
    const pending={customerId,status:"pending",distance:2,price:8};
    const driver=driverDb(),ref=doc(driver,"users/"+driverId);
    const acceptance={status:"accepted",driverId,driverName:"Test",vehicleType:"standard",driverPhone:"000000000",driverPhotoURL:""};
    const presence=()=>setDoc(doc(driver,"driverPresence/"+driverId),{lat:32,lng:13,available:true,updatedAt:serverTimestamp()});
    for(const days of [1,7,30,-1]){
      await seed({["users/"+driverId]:{role:"driver",approved:true,driverAccepting:true,walletBalanceMinor:1000,driverBanDays:days,driverBanStartedAt:Timestamp.fromMillis(Date.now()-60000)},
        ["rides/pending-"+days]:pending});
      const ride=doc(driver,"rides/pending-"+days);
      await assertFails(getDoc(ride));await assertFails(updateDoc(ride,acceptance));await assertFails(presence());
    }
    await seed({"rides/current":{customerId,driverId,status:"accepted",driverArrived:false,rideStarted:false,price:20}});
    const current=doc(driver,"rides/current");
    await assertSucceeds(getDoc(current));await assertSucceeds(updateDoc(current,{driverArrived:true}));
    await assertSucceeds(updateDoc(current,{rideStarted:true,rideStartedAt:serverTimestamp()}));
    const batch=writeBatch(driver);
    batch.update(current,{status:"completed"});
    batch.update(ref,{walletBalanceMinor:800,lastCommissionRideId:"current"});
    batch.set(doc(driver,"commissionTransactions/current"),{rideId:"current",driverId,customerId,fareMinor:2000,commissionMinor:200,rateBasisPoints:1000,balanceBeforeMinor:1000,balanceAfterMinor:800,createdAt:serverTimestamp()});
    await assertSucceeds(batch.commit());
    for(const days of [1,7,30]){
      await seed({["users/"+driverId]:{role:"driver",approved:true,driverAccepting:false,walletBalanceMinor:800,driverBanDays:days,driverBanStartedAt:Timestamp.fromMillis(Date.now()-(days+1)*86400000)},
        ["rides/expired-"+days]:pending});
      await assertSucceeds(updateDoc(ref,{driverAccepting:true}));await assertSucceeds(presence());
      await assertSucceeds(updateDoc(doc(driver,"rides/expired-"+days),acceptance));
    }
  });

  it("transitions a new support ticket to review atomically on the first authenticated staff reply", async()=>{
    await seed({["admins/"+adminId]:{role:"admin"},["admins/"+staffId]:{role:"supervisor",permissions:["support"],displayName:"Verified Staff",displayTitle:"الدعم الفني"},"supportTickets/review":{ownerId:customerId,subject:"Test",message:"Help",status:"pending"}});
    const owner=driverDb(customerId),staff=driverDb(staffId),admin=driverDb(adminId);
    const ticket=doc(owner,"supportTickets/review");
    await assertFails(updateDoc(ticket,{status:"processing"}));
    await assertSucceeds(setDoc(doc(owner,"supportTickets/review/messages/owner-1"),{text:"More info",senderRole:"owner",senderName:"صاحب الشكوى",senderTitle:"",createdAt:serverTimestamp()}));
    if((await getDoc(ticket)).data().status!=="pending")throw Error("Owner message changed review status");
    const batch=writeBatch(staff);
    batch.update(doc(staff,"supportTickets/review"),{status:"processing",reply:"First staff reply",updatedAt:serverTimestamp(),lastSupervisorActionId:"first-review",replyAuthorName:"Verified Staff",replyAuthorTitle:"الدعم الفني"});
    batch.set(doc(staff,"supervisorActivity/first-review"),{actorUid:staffId,actorName:"Verified Staff",actorTitle:"الدعم الفني",action:"support_reply",ticketId:"review",status:"processing",createdAt:serverTimestamp()});
    await assertSucceeds(batch.commit());
    const reviewing=(await getDoc(ticket)).data();
    if(reviewing.status!=="processing"||reviewing.reply!=="First staff reply")throw Error("First reply and review not saved");
    await assertSucceeds(setDoc(doc(staff,"supportTickets/review/messages/staff-2"),{text:"Second reply",senderRole:"staff",senderName:"Verified Staff",senderTitle:"الدعم الفني",createdAt:serverTimestamp()}));
    const closing=writeBatch(admin);
    closing.update(doc(admin,"supportTickets/review"),{status:"resolved",closedAt:serverTimestamp(),closedByName:"إدارة جايك",closedByTitle:"الإدارة الرئيسية",lastSupervisorActionId:"close-review"});
    closing.set(doc(admin,"supervisorActivity/close-review"),{actorUid:adminId,actorName:"إدارة جايك",actorTitle:"الإدارة الرئيسية",action:"support_close",ticketId:"review",status:"resolved",createdAt:serverTimestamp()});
    await assertSucceeds(closing.commit());
    const closed=(await getDoc(ticket)).data();
    if(closed.status!=="resolved"||closed.reply!=="First staff reply")throw Error("Closure lost original reply");
    await assertFails(setDoc(doc(owner,"supportTickets/review/messages/after-close"),{text:"More",senderRole:"owner",senderName:"صاحب الشكوى",senderTitle:"",createdAt:serverTimestamp()}));
  });

  function debtBatch(db,{id="debt-1",uid=driverId,before=2000,amount=5000,reverse=false,actorUid=adminId,reason="Test charge",overrides={},userOverrides={}}={}){
    const batch=writeBatch(db),after=before+(reverse?amount:-amount);
    batch.update(doc(db,"users/"+uid),{walletBalanceMinor:after,[reverse?"lastWalletDebtReversalId":"lastWalletDebtId"]:id,...userOverrides});
    batch.set(doc(db,(reverse?"walletDebtReversals":"walletDebts")+"/"+id),{driverId:uid,amountMinor:amount,balanceBeforeMinor:before,balanceAfterMinor:after,reason,actorUid,actorName:"إدارة جايك",actorTitle:"الإدارة الرئيسية",createdAt:serverTimestamp(),...overrides});
    return batch.commit();
  }
  async function seedDebt(){
    await seed({["admins/"+adminId]:{role:"admin"},["admins/"+staffId]:{role:"supervisor",permissions:["wallet"]},["users/"+driverId]:{role:"driver",approved:true,driverAccepting:true,walletBalanceMinor:2000},["users/"+otherId]:{role:"driver",approved:true,walletBalanceMinor:4000},["users/"+customerId]:{role:"customer",walletBalanceMinor:2000},"rides/debt-pending":{customerId,status:"pending",distance:2,price:10}});
  }
  it("admin debt is atomic, visible only to its owner/admin, and blocks new ride acceptance at -30",async()=>{
    await seedDebt();
    const admin=driverDb(adminId),driver=driverDb(),other=driverDb(otherId),staff=driverDb(staffId);
    await assertSucceeds(debtBatch(admin));
    const balance=(await assertSucceeds(getDoc(doc(driver,"users/"+driverId)))).data().walletBalanceMinor;
    if(balance!==-3000)throw Error("incorrect debit");
    await assertSucceeds(getDoc(doc(driver,"walletDebts/debt-1")));
    await assertSucceeds(getDocs(query(collection(driver,"walletDebts"),where("driverId","==",driverId))));
    await assertFails(getDocs(collection(driver,"walletDebts")));
    await assertFails(getDocs(query(collection(other,"walletDebts"),where("driverId","==",driverId))));
    await assertSucceeds(getDoc(doc(admin,"walletDebts/debt-1")));
    await assertFails(getDoc(doc(other,"walletDebts/debt-1")));
    await assertFails(getDoc(doc(staff,"walletDebts/debt-1")));
    await assertFails(updateDoc(doc(admin,"walletDebts/debt-1"),{reason:"edited"}));
    await assertFails(deleteDoc(doc(admin,"walletDebts/debt-1")));
    const acceptance={status:"accepted",driverId,driverName:"Test Driver",vehicleType:"economical",driverPhone:"000000000",driverPhotoURL:""};
    await assertFails(updateDoc(doc(driver,"rides/debt-pending"),acceptance));
    await assertSucceeds(debtBatch(admin,{reverse:true,before:-3000}));
    if((await getDoc(doc(driver,"users/"+driverId))).data().walletBalanceMinor!==2000)throw Error("incorrect reversal");
    await assertSucceeds(updateDoc(doc(driver,"rides/debt-pending"),acceptance));
  });
  it("rejects unpaired writes, forged identity, invalid amounts and unauthorized or mixed debt operations",async()=>{
    await seedDebt();const admin=driverDb(adminId),driver=driverDb(),staff=driverDb(staffId);
    await assertFails(debtBatch(driver,{actorUid:driverId}));
    await assertFails(debtBatch(staff,{actorUid:staffId}));
    await assertFails(debtBatch(admin,{uid:customerId}));
    await assertFails(debtBatch(admin,{amount:0}));
    await assertFails(debtBatch(admin,{amount:-1}));
    await assertFails(debtBatch(admin,{amount:1.5}));
    await assertFails(debtBatch(admin,{amount:1000001}));
    await assertFails(debtBatch(admin,{reason:" \t "}));
    await assertFails(debtBatch(admin,{actorUid:staffId}));
    await assertFails(debtBatch(admin,{overrides:{actorName:"Fake"}}));
    await assertFails(debtBatch(admin,{overrides:{balanceAfterMinor:-2999}}));
    await assertFails(debtBatch(admin,{overrides:{driverId:otherId}}));
    await assertFails(debtBatch(admin,{userOverrides:{approved:false}}));
    await assertFails(updateDoc(doc(admin,"users/"+driverId),{walletBalanceMinor:-3000,lastWalletDebtId:"missing"}));
    await assertFails(updateDoc(doc(admin,"users/"+driverId),{lastWalletDebtId:"forged"}));
    await assertFails(setDoc(doc(admin,"walletDebts/alone"),{driverId,amountMinor:5000,balanceBeforeMinor:2000,balanceAfterMinor:-3000,reason:"Alone",actorUid:adminId,actorName:"إدارة جايك",actorTitle:"الإدارة الرئيسية",createdAt:serverTimestamp()}));
    if((await getDoc(doc(driver,"users/"+driverId))).data().walletBalanceMinor!==2000)throw Error("invalid write mutated balance");
  });
  it("reverses exactly the original debit once while preserving subsequent credits",async()=>{
    await seedDebt();const admin=driverDb(adminId),driver=driverDb();
    await assertFails(debtBatch(admin,{id:"missing",reverse:true,before:2000}));
    await assertSucceeds(debtBatch(admin));
    await assertSucceeds(setDoc(doc(driver,"walletTopups/debt-topup"),{driverId,driverEmail:"driver@example.test",amountMinor:3000,status:"pending",createdAt:serverTimestamp()}));
    const credit=writeBatch(admin);
    credit.update(doc(admin,"walletTopups/debt-topup"),{status:"approved",reviewedBy:adminId,reviewedAt:serverTimestamp(),reviewAuditVersion:1});
    credit.update(doc(admin,"users/"+driverId),{walletBalanceMinor:0,lastWalletTopupId:"debt-topup"});
    credit.set(doc(admin,"walletTransactions/debt-topup"),{topupId:"debt-topup",driverId,type:"topup",amountMinor:3000,balanceBeforeMinor:-3000,balanceAfterMinor:0,createdAt:serverTimestamp()});
    await assertSucceeds(credit.commit());
    await assertFails(debtBatch(admin,{reverse:true,before:0,amount:4999}));
    await assertFails(debtBatch(admin,{reverse:true,uid:otherId,before:4000}));
    await assertSucceeds(debtBatch(admin,{reverse:true,before:0}));
    await assertSucceeds(getDoc(doc(driver,"walletDebtReversals/debt-1")));
    if((await getDoc(doc(driver,"users/"+driverId))).data().walletBalanceMinor!==5000)throw Error("later credit lost");
    await assertFails(debtBatch(admin,{reverse:true,before:5000}));
    await assertFails(debtBatch(admin,{before:5000}));
    await assertFails(deleteDoc(doc(admin,"walletDebtReversals/debt-1")));
    await assertFails(updateDoc(doc(admin,"walletDebtReversals/debt-1"),{reason:"altered"}));
  });


  it("preserves commission settlement for the current ride even when admin debt exceeds the stopping limit",async()=>{
    await seedDebt();const admin=driverDb(adminId),driver=driverDb();
    await seed({"rides/debt-in-progress":{customerId,driverId,status:"accepted",rideStarted:true,price:20}});
    await assertSucceeds(debtBatch(admin,{amount:6000}));
    const batch=writeBatch(driver);
    batch.update(doc(driver,"rides/debt-in-progress"),{status:"completed"});
    batch.update(doc(driver,"users/"+driverId),{walletBalanceMinor:-4200,lastCommissionRideId:"debt-in-progress"});
    batch.set(doc(driver,"commissionTransactions/debt-in-progress"),{rideId:"debt-in-progress",driverId,customerId,fareMinor:2000,commissionMinor:200,rateBasisPoints:1000,balanceBeforeMinor:-4000,balanceAfterMinor:-4200,createdAt:serverTimestamp()});
    await assertSucceeds(batch.commit());
    if((await getDoc(doc(driver,"users/"+driverId))).data().walletBalanceMinor!==-4200)throw Error("incorrect final balance");
    await assertSucceeds(debtBatch(admin,{amount:6000,reverse:true,before:-4200}));
    if((await getDoc(doc(driver,"users/"+driverId))).data().walletBalanceMinor!==1800)throw Error("commission lost");
  });


  it("coupon campaigns are admin-only, disabled on creation, and require server rollout for activation",async()=>{
    await seed({["admins/"+adminId]:{role:"admin"},["admins/"+staffId]:{role:"supervisor",permissions:["wallet"]}});
    const admin=driverDb(adminId),customer=driverDb(customerId),staff=driverDb(staffId);
    const ref=db=>doc(db,"rideCoupons/JAYEK20");
    const data={type:"percent",value:20,maxDiscountLYD:5,minFareLYD:10,maxUses:100,usedCount:0,usedDiscountLYD:0,expiresAt:Timestamp.fromMillis(Date.now()+3600000),enabled:false,createdBy:adminId,updatedBy:adminId,createdAt:serverTimestamp(),updatedAt:serverTimestamp()};
    await assertFails(setDoc(ref(customer),data));
    await assertFails(setDoc(ref(staff),data));
    await assertFails(setDoc(ref(admin),{...data,enabled:true}));
    await assertSucceeds(setDoc(ref(admin),data));
    await assertFails(getDoc(ref(customer)));await assertFails(getDoc(ref(staff)));
    await assertFails(updateDoc(ref(admin),{usedCount:1}));
    await assertFails(updateDoc(ref(admin),{enabled:true,updatedBy:adminId,updatedAt:serverTimestamp()}));
    await assertFails(setDoc(doc(admin,"couponConfig/rollout"),{enabled:true,version:1}));
    await seed({"couponConfig/rollout":{enabled:true,version:1}});
    await assertSucceeds(getDoc(doc(customer,"couponConfig/rollout")));
    await assertSucceeds(updateDoc(ref(admin),{enabled:true,updatedBy:adminId,updatedAt:serverTimestamp()}));
    await assertSucceeds(updateDoc(ref(admin),{enabled:false,updatedBy:adminId,updatedAt:serverTimestamp()}));
    await assertFails(deleteDoc(ref(admin)));
  });

  it("blocks direct-client coupon injection and false redemption or settlement records",async()=>{
    await seed({["admins/"+adminId]:{role:"admin"},["users/"+customerId]:{role:"customer"}});
    const customer=driverDb(customerId),admin=driverDb(adminId);
    const ride={customerId,status:"pending",distance:10,price:20,carType:"standard"};
    await assertSucceeds(setDoc(doc(customer,"rides/normal-coupon-test"),ride));
    await assertFails(setDoc(doc(customer,"rides/fake-coupon"),{...ride,couponVersion:1,couponCode:"JAYEK20",discountLYD:5,customerPayLYD:15}));
    await assertFails(updateDoc(doc(admin,"rides/normal-coupon-test"),{couponVersion:1,couponCode:"JAYEK20",discountLYD:5,customerPayLYD:15}));
    for(const db of [admin,customer,driverDb()]){
      await assertFails(setDoc(doc(db,"couponRedemptions/fake"),{customerId,discountLYD:5}));
      await assertFails(setDoc(doc(db,"couponSettlements/fake"),{driverId,discountLYD:5}));
    }
  });
});
