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
  deleteDoc,
  writeBatch,
  updateDoc,
  runTransaction,
  serverTimestamp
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
    await assertSucceeds(staffReply(staff,"other","after-reinstatement",staffId,"Reinstated Supervisor","مبرمج جايك"));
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
});
