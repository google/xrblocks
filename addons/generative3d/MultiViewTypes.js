//#region src/addons/generative3d/MultiViewTypes.ts
/**
* Default 4-angle orthographic turntable layout (4 columns):
* Front (0°), Right (90°), Back (180°), Left (270°).
*/
const FOUR_VIEW_BASES = [
	{
		name: "front",
		column: 0,
		viewDir: [
			0,
			0,
			1
		],
		rightDir: [
			1,
			0,
			0
		],
		upDir: [
			0,
			1,
			0
		]
	},
	{
		name: "right",
		column: 1,
		viewDir: [
			1,
			0,
			0
		],
		rightDir: [
			0,
			0,
			-1
		],
		upDir: [
			0,
			1,
			0
		]
	},
	{
		name: "back",
		column: 2,
		viewDir: [
			0,
			0,
			-1
		],
		rightDir: [
			-1,
			0,
			0
		],
		upDir: [
			0,
			1,
			0
		]
	},
	{
		name: "left",
		column: 3,
		viewDir: [
			-1,
			0,
			0
		],
		rightDir: [
			0,
			0,
			1
		],
		upDir: [
			0,
			1,
			0
		]
	}
];
//#endregion
export { FOUR_VIEW_BASES };
