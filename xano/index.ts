import { workspace } from "@xano/sdk";
import { household } from "./tables/household.js";
import { user } from "./tables/user.js";
import { location } from "./tables/location.js";
import { item } from "./tables/item.js";
import { alertLog } from "./tables/alert_log.js";
import { shoppingEntry } from "./tables/shopping_entry.js";
import { authApi, signup, login, me } from "./api/auth.js";
import {
  itemsApi,
  listItems,
  createItem,
  updateItem,
  deleteItem,
  consume,
  listLocations,
  createLocation,
  updateLocation,
  deleteLocation,
} from "./api/items.js";
import {
  householdApi,
  createHousehold,
  joinByInvite,
  getHousehold,
  updateHousehold,
  listMembers,
  regenerateInvite,
  kickMember,
  listAlerts,
  testAlert,
} from "./api/household.js";
import { shoppingApi, listShopping, addShopping, updateShopping, restockShopping } from "./api/shopping.js";
import { expiryDigest, checkExpiringItems, testAlertDigest, sendTestAlert } from "./functions/expiry.js";
import { startHousehold, joinHousehold, newInviteCode, removeMember } from "./functions/household.js";
import { restockEntry, listIfMissing } from "./functions/shopping.js";
import { saveLocation } from "./functions/locations.js";
import { consumeItem, editItem } from "./functions/items.js";
import { nightlyExpiryCheck } from "./tasks/nightly-expiry.js";
import {
  expiryCheckFlagsOnce,
  emptyItemsListedOnce,
  testAlertFlagsNothing,
  testAlertsRunOut,
} from "./tests/expiry.js";
import {
  startThenJoinHousehold,
  joinGuessesRunOut,
  newInviteCodeLocksOldOneOut,
  removeMemberKicksThemOut,
} from "./tests/household.js";
import { restockTopsUpOrAdds } from "./tests/shopping.js";
import { locationNamesStayUnique } from "./tests/locations.js";
import { consumeBottomsOutAtZero, consumeListsEmptiesRightAway, editItemClearsExpiry } from "./tests/items.js";

export default workspace("pantry")
  .registerTables([household, user, location, item, alertLog, shoppingEntry])
  .registerApiGroups([authApi, itemsApi, householdApi, shoppingApi])
  .registerQueries([
    signup,
    login,
    me,
    listItems,
    createItem,
    updateItem,
    deleteItem,
    consume,
    listLocations,
    createLocation,
    updateLocation,
    deleteLocation,
    createHousehold,
    joinByInvite,
    getHousehold,
    updateHousehold,
    listMembers,
    regenerateInvite,
    kickMember,
    listAlerts,
    testAlert,
    listShopping,
    addShopping,
    updateShopping,
    restockShopping,
  ])
  .registerFunctions([
    expiryDigest,
    checkExpiringItems,
    testAlertDigest,
    sendTestAlert,
    startHousehold,
    joinHousehold,
    newInviteCode,
    removeMember,
    restockEntry,
    listIfMissing,
    saveLocation,
    consumeItem,
    editItem,
  ])
  .registerTasks([nightlyExpiryCheck])
  .registerWorkflowTests([
    expiryCheckFlagsOnce,
    emptyItemsListedOnce,
    testAlertFlagsNothing,
    testAlertsRunOut,
    startThenJoinHousehold,
    joinGuessesRunOut,
    newInviteCodeLocksOldOneOut,
    removeMemberKicksThemOut,
    restockTopsUpOrAdds,
    locationNamesStayUnique,
    consumeBottomsOutAtZero,
    consumeListsEmptiesRightAway,
    editItemClearsExpiry,
  ]);
