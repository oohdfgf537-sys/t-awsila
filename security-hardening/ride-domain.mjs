// Isolated domain logic. Requires a trusted routing adapter and transactional store.
export function quoteFareMinor(distanceMeters, category) {
  const rates = {standard:100,comfort:125,family:150};
  if (!Number.isSafeInteger(distanceMeters) || distanceMeters < 0 || distanceMeters > 2000000 || !Object.hasOwn(rates,category)) throw new Error("INVALID_QUOTE");
  return Math.round((500000 + distanceMeters * 150) * rates[category] / 100000);
}
export async function createQuote({routing,store,uid,pickup,destination,category,now,id}) {
  if (!uid || !id || !Number.isSafeInteger(now)) throw new Error("INVALID_IDENTITY");
  for (const p of [pickup,destination]) if (!p || !Number.isFinite(p.lat) || !Number.isFinite(p.lng) || Math.abs(p.lat)>90 || Math.abs(p.lng)>180) throw new Error("INVALID_COORDINATES");
  const distanceMeters = await routing.distanceMeters(pickup,destination);
  const quote = {uid,pickup,destination,category,distanceMeters,fareMinor:quoteFareMinor(distanceMeters,category),expiresAt:now+120000};
  await store.createQuote(id,quote);
  return quote;
}
export async function acceptRide({store,uid,rideId,now}) {
  if (!uid || !rideId || !Number.isSafeInteger(now)) throw new Error("INVALID_REQUEST");
  return store.transaction(async tx=>{
    const ride=await tx.getRide(rideId), driver=await tx.getDriver(uid), lock=await tx.getLock(uid);
    if (!ride || ride.status!=="pending" || ride.customerId===uid || !driver || driver.role!=="driver" || driver.approved!==true || driver.driverAccepting!==true || driver.bannedUntil===-1 || !Number.isSafeInteger(driver.bannedUntil) || driver.bannedUntil>now || !Number.isSafeInteger(driver.walletBalanceMinor) || driver.walletBalanceMinor<=-3000 || lock) throw new Error("NOT_ELIGIBLE");
    tx.setRide(rideId,{...ride,status:"accepted",driverId:uid});
    tx.setLock(uid,{rideId});
    return {rideId,driverId:uid};
  });
}
