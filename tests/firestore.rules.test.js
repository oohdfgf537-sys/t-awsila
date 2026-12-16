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

const driverId = "driver-1";
const customerId = "customer-1";
const adminId = "admin-1";

async function seed(dataByPath) {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    for (const [path, data] of Object.entries(dataByPath)) {
      await setDoc(doc(db, path), data);
    }
  });
}

function driverDb(uid = driverId) {
  return testEnv.authenticatedContext(uid).firestore();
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

  it("blocks a driver at the configured 30 LYD debt limit from accepting a ride", async () => {
    await seed({
      [`users/${driverId}`]: {
        role: "driver",
        approved: true,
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

  it("allows a driver below the 30 LYD debt limit to accept a ride", async () => {
    await seed({
      [`users/${driverId}`]: {role:"driver",approved:true,walletBalanceMinor:-2999},
      "rides/ride-below-limit":{customerId,status:"pending",distance:2,price:10}
    });
    await assertSucceeds(updateDoc(doc(driverDb(),"rides/ride-below-limit"),{
      status:"accepted",driverId,driverName:"Test Driver",vehicleType:"economical",
      driverPhone:"000000000",driverPhotoURL:""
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
    wrong.update(topup,{status:"approved"});
    wrong.update(user,{walletBalanceMinor:5900,lastWalletTopupId:"topup-admin"});
    wrong.set(ledger,{...data,amountMinor:6000,balanceAfterMinor:5900});
    await assertFails(wrong.commit());
    const batch = writeBatch(db);
    batch.update(topup,{status:"approved"});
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
    await assertSucceeds(updateDoc(doc(driverDb(adminId),"supportTickets/test"),{reply:"Answer",status:"resolved",updatedAt:serverTimestamp()}));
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
      "users/staff":{role:"customer"},
      "users/other":{role:"driver",approved:true,walletBalanceMinor:0},
      "driverApplications/other":{status:"pending"},
      "walletTopups/other":{driverId:"other",status:"pending",amountMinor:3000},
      "supportTickets/other":{ownerId:"other",status:"pending"},
      "commissionTransactions/other":{driverId:"other"}
    });
    const admin=driverDb(adminId), staff=driverDb("staff");
    const ref=doc(admin,"admins/staff");
    await assertSucceeds(setDoc(ref,{role:"supervisor",permissions:["applications","wallet","support"]}));
    for(const path of ["driverApplications/other","walletTopups/other","supportTickets/other"]) await assertSucceeds(getDoc(doc(staff,path)));
    for(const path of ["driverApplications/other","walletTopups/other"]) await assertFails(updateDoc(doc(staff,path),{status:"approved"}));
    await assertFails(updateDoc(doc(staff,"users/other"),{walletBalanceMinor:3000}));
    await assertFails(getDoc(doc(staff,"users/other")));
    await assertFails(getDoc(doc(staff,"commissionTransactions/other")));
    await assertFails(setDoc(doc(staff,"admins/staff"),{role:"admin"}));
    await assertFails(setDoc(doc(staff,"admins/new"),{role:"supervisor",permissions:["support"]}));
    await assertFails(deleteDoc(doc(admin,"admins/"+adminId)));
    await assertSucceeds(updateDoc(doc(staff,"supportTickets/other"),{reply:"Answer",status:"resolved",updatedAt:serverTimestamp()}));
    await assertSucceeds(updateDoc(ref,{permissions:["support"]}));
    await assertFails(getDoc(doc(staff,"walletTopups/other")));
    await assertSucceeds(deleteDoc(ref));
    await assertFails(getDoc(doc(staff,"supportTickets/other")));
  });
  describe("administrative wallet withdrawals", function () {
    const driverPath="users/"+driverId;
    const withdrawalPath="walletWithdrawals/withdrawal-1";
    const data=(overrides={})=>({
      driverId, amountMinor:5000, balanceBeforeMinor:19000, balanceAfterMinor:14000,
      reason:"Correction", adminId, createdAt:serverTimestamp(), ...overrides
    });
    beforeEach(async ()=>{
      await seed({
        ["admins/"+adminId]:{role:"admin"},
        "admins/staff":{role:"supervisor",permissions:["wallet"]},
        [driverPath]:{role:"driver",approved:true,walletBalanceMinor:19000},
        ["users/"+customerId]:{role:"customer",walletBalanceMinor:19000},
        "walletTransactions/original-topup":{type:"topup",driverId,amountMinor:19000}
      });
    });
    const debit=(db,x=data(),target=driverId,id="withdrawal-1")=>{
      const batch=writeBatch(db);
      batch.update(doc(db,"users/"+target),{walletBalanceMinor:x.balanceAfterMinor,lastWalletWithdrawalId:id});
      batch.set(doc(db,"walletWithdrawals/"+id),x);
      return batch.commit();
    };
    it("allows an atomic partial deduction and preserves the original top-up",async()=>{
      const db=driverDb(adminId);
      await assertSucceeds(debit(db));
      if((await getDoc(doc(db,driverPath))).data().walletBalanceMinor!==14000)throw Error("Incorrect debit");
      if(!(await getDoc(doc(db,"walletTransactions/original-topup"))).exists())throw Error("Top-up lost");
      await assertSucceeds(getDoc(doc(driverDb(),withdrawalPath)));
      await assertFails(getDoc(doc(driverDb(customerId),withdrawalPath)));
      await assertFails(debit(db,data({balanceBeforeMinor:14000,balanceAfterMinor:9000})));
      await assertFails(updateDoc(doc(db,withdrawalPath),{reason:"Changed"}));
      await assertFails(deleteDoc(doc(db,withdrawalPath)));
      if((await getDoc(doc(db,driverPath))).data().walletBalanceMinor!==14000)throw Error("Duplicate debit");
    });
    it("allows withdrawing the entire available balance",async()=>{
      await assertSucceeds(debit(driverDb(adminId),data({amountMinor:19000,balanceAfterMinor:0})));
    });
    it("rejects overdraw, invalid amount, wrong balance, missing reason and impersonation",async()=>{
      const db=driverDb(adminId);
      for(const x of [
        data({amountMinor:20000,balanceAfterMinor:-1000}),
        data({amountMinor:0,balanceAfterMinor:19000}),
        data({amountMinor:-5000,balanceAfterMinor:24000}),
        data({amountMinor:50.5,balanceAfterMinor:18949.5}),
        data({balanceBeforeMinor:20000,balanceAfterMinor:15000}),
        data({balanceAfterMinor:13000}),
        data({reason:""}),
        data({adminId:"forged"})
      ])await assertFails(debit(db,x));
      await assertFails(debit(db,data({driverId:customerId}),customerId));
      await assertFails(debit(db,data({driverId:customerId})));
    });
    it("rejects withdrawals from drivers, customers and supervisors",async()=>{
      for(const uid of [driverId,customerId,"staff"]){
        await assertFails(debit(driverDb(uid),data({adminId:uid})));
      }
    });
    it("requires both balance and immutable ledger in the same operation",async()=>{
      const db=driverDb(adminId);
      await assertFails(updateDoc(doc(db,driverPath),{walletBalanceMinor:14000,lastWalletWithdrawalId:"withdrawal-1"}));
      await assertFails(updateDoc(doc(db,driverPath),{lastWalletWithdrawalId:"withdrawal-1"}));
      await assertFails(setDoc(doc(db,withdrawalPath),data()));
      await assertFails(updateDoc(doc(db,driverPath),{walletBalanceMinor:14000}));
    });
    it("blocks a full top-up cancellation from overdraw after a partial deduction",async()=>{
      const db=driverDb(adminId);
      await assertSucceeds(debit(db));
      const batch=writeBatch(db);
      batch.update(doc(db,driverPath),{walletBalanceMinor:-5000,lastWalletReversalId:"original-topup"});
      batch.set(doc(db,"walletReversals/original-topup"),data({amountMinor:19000,balanceBeforeMinor:14000,balanceAfterMinor:-5000}));
      await assertFails(batch.commit());
    });
  });

});
