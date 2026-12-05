import { describe, it, expect } from "vitest";
import { validEstimateRange } from "./estimate-range";
describe("estimate range validation", () => {
  it.each([{min:0,max:0},{min:100,max:500},{min:12.5,max:12.5}])("accepts %j", value => expect(validEstimateRange(value)).toBe(true));
  it.each([null,undefined,{}, {min:-1,max:10},{min:100,max:10},{min:"1",max:5},{min:1,max:Infinity},{min:NaN,max:10}])("rejects %j", value => expect(validEstimateRange(value)).toBe(false));
});
