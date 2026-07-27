import { createApprovedStockTokenTrackBPolicy } from '@project-dino/contracts/approved-stock-token-track-b';
import type { TrackBRouterPolicy } from '@project-dino/contracts/track-b-router';
import { approvedAaplUniswapV3Config } from './approved-aapl-uniswap-binding.js';
import type { TrackBUniswapV3PoolBinding } from './track-b-market-eligibility.js';
import type { UniswapV3TrackBConfig } from './uniswap-v3-track-b-adapter.js';

type RawMarket = Readonly<{
  symbol: string;
  assetId: string;
  stockToken: `0x${string}`;
  pool: `0x${string}`;
  poolCodeHash: `0x${string}`;
  fee: 100 | 500 | 3000 | 10000;
  minimumLiquidity: string;
}>;

export type ApprovedStockTokenUniswapMarket = Readonly<{
  symbol: string;
  assetId: string;
  poolBinding: TrackBUniswapV3PoolBinding;
  config: UniswapV3TrackBConfig;
  policy: TrackBRouterPolicy;
}>;

const stockTokenCodeHash =
  '0x6c1fdd40002dcb440c7fff6a84171404d279ccb057803b65826f7546acd65630' as const;

const rawMarkets = [
  {
    symbol: 'P',
    assetId:
      '0x0000000000000000000000000000000002c4d1ce31ec4310b2c507c921a52b70',
    stockToken: '0x1Cdad396DB64BDa184d5182A97Dd9B3C62100b7D',
    pool: '0x0425C69694c9357b6F2DAeb9897795fcD9c6e6cB',
    poolCodeHash:
      '0x8dec73bb067492cd452f63883b7423a27b83bd6ae5bc65ed2f01854f5109a66b',
    fee: 10000,
    minimumLiquidity: '1695380847696583'
  },
  {
    symbol: 'APLD',
    assetId:
      '0x0000000000000000000000000000000004a960b45163413698f0f69b5454785d',
    stockToken: '0xb8DBf92F9741c9ac1c32115E78581f23509916FD',
    pool: '0x3B2ebc77D892CD02c913b9dA9A8354D7925F4C8c',
    poolCodeHash:
      '0x6a6d7bf197ed886a9c9c1a60774df0fbce67a1756c7c112f7b1004c57647e4af',
    fee: 10000,
    minimumLiquidity: '2818131852393462'
  },
  {
    symbol: 'QBTS',
    assetId:
      '0x000000000000000000000000000000000a924e0d878747e586c22887bc2d82b1',
    stockToken: '0xC583c60aeF9Dc401Da72cEC1B404743a93cea1Cc',
    pool: '0x9eb22AD27148Cb90423422eC8A4a2ECF267E96bf',
    poolCodeHash:
      '0x126063d6cd99bf983c175996bf73154af58319a90de177fa38ac7673dca93613',
    fee: 10000,
    minimumLiquidity: '3804023044893958'
  },
  {
    symbol: 'SMCI',
    assetId:
      '0x000000000000000000000000000000000cfe41021541408ab92f19e6af2fa729',
    stockToken: '0xc01aA1fECeC0605b13bc84874ff7256C0f5F562a',
    pool: '0x9f0167dA6D9738b57CbA0833a541Db77762fB7Bb',
    poolCodeHash:
      '0xc3105a680ff9b7741e4a1c724c7f72e7e7ad0801de8fbe35b4e8b93b43ec94fc',
    fee: 10000,
    minimumLiquidity: '3177415727628501'
  },
  {
    symbol: 'DELL',
    assetId:
      '0x0000000000000000000000000000000014eaef73a2c44d62b7952cfd0a44ff51',
    stockToken: '0x941AE714EC6D8130c7B75d67160Ca08f1e7d11Dd',
    pool: '0xc30c89cB7815A1488b7998D15eEC73961707Fc5a',
    poolCodeHash:
      '0xa2e794b40c7c1a8e14db1eedea1774dcbca080183f11c980ad86024b424a4fc6',
    fee: 10000,
    minimumLiquidity: '226855041649973'
  },
  {
    symbol: 'MXL',
    assetId:
      '0x0000000000000000000000000000000014f96c01ad254647b2617a5686d6053a',
    stockToken: '0x48961813349333209994750ffA89b3c5C22eC969',
    pool: '0x5859a41c8063a82Bd896bC3F39EdE983856DaaF6',
    poolCodeHash:
      '0xb9ad1de9146e553c018e58fb77523d707796ac20fa75580607245b6e49380993',
    fee: 10000,
    minimumLiquidity: '1851683453786767'
  },
  {
    symbol: 'WDAY',
    assetId:
      '0x000000000000000000000000000000001805c8a4eb1a4b3fa49e2698c0da6baa',
    stockToken: '0x82DA4646242e1D962e96e932269Dc644c94a9CaA',
    pool: '0xcF64702D2538149a2e84FfA96b00ee745195791D',
    poolCodeHash:
      '0xc054987da34b9fe34686eeebdd7bbfb86186cba77b70e4ad2056be6ebe827356',
    fee: 10000,
    minimumLiquidity: '1675480852169195'
  },
  {
    symbol: 'SPCX',
    assetId:
      '0x000000000000000000000000000000001aa9c9cc0bf34c5e95cfe7168463d310',
    stockToken: '0x4a0E65A3EcceC6dBe60AE065F2e7bb85Fae35eEa',
    pool: '0xEb07d9587eFD1778dFb9c385Ec43EF6d5F9fE401',
    poolCodeHash:
      '0x7a9fabba594ddf8e345189befa209187ac132a025e8ed02fabfe9a11e199fefb',
    fee: 3000,
    minimumLiquidity: '107503939995117203'
  },
  {
    symbol: 'AVGO',
    assetId:
      '0x000000000000000000000000000000001bbb45628de84cb2917abd26680c7ab9',
    stockToken: '0x156E175DD063a8cE274C50654eF40e0032b3fbcF',
    pool: '0xC3DaBBED6574E1Ef93C9E3e68E4E30bA77CA38be',
    poolCodeHash:
      '0xa2e91482ddf6e24502246ba00a21a0c0921544d8740ea3fc66bb6094bd001778',
    fee: 10000,
    minimumLiquidity: '919550971999647'
  },
  {
    symbol: 'SPY',
    assetId:
      '0x000000000000000000000000000000001c6f27a62789417d8ed359ed3c2d3da1',
    stockToken: '0x117cc2133c37B721F49dE2A7a74833232B3B4C0C',
    pool: '0xA43b424Bc609495AED4BCD88d654934b510B0aD9',
    poolCodeHash:
      '0xb2aa04c6ef7beacbe54df8dac41f0d0eccbd6e4f0d91e96f840a6e9373889f1d',
    fee: 3000,
    minimumLiquidity: '6279991935387'
  },
  {
    symbol: 'CCL',
    assetId:
      '0x000000000000000000000000000000001cf204e4aa464340bf2e68461ff6d8d3',
    stockToken: '0x9651342CeA770aE9a2969Ba2A52611523146aef9',
    pool: '0xB19AcE635Ef3A28B85bFB01Bae97d0DE80750680',
    poolCodeHash:
      '0x07bc64256fe2bc8675afd6cd6223e506d172f198017634a986b354c52bbd4607',
    fee: 10000,
    minimumLiquidity: '3340316965380264'
  },
  {
    symbol: 'QQQ',
    assetId:
      '0x000000000000000000000000000000002470b933c52d47ccad017ed9ee80c9ed',
    stockToken: '0xD5f3879160bc7c32ebb4dC785F8a4F505888de68',
    pool: '0xEbD78dcfc8a6b3A696f1E191aD1ff321f9579f79',
    poolCodeHash:
      '0x084dd398b63b9cbd7bf9f9fcb53a6efd5c3fb7ddc36db2640de68ef47405e5f5',
    fee: 3000,
    minimumLiquidity: '682812690555492'
  },
  {
    symbol: 'NNE',
    assetId:
      '0x000000000000000000000000000000002850ddf4a89a4195905c49a4ef7af8a5',
    stockToken: '0xBEF75684C43c4ea7BD18Dd532a2244674Ee8b926',
    pool: '0x8368991BF7f5380CecD4a6f4fc4eA151d62343Bc',
    poolCodeHash:
      '0xaf5b59e8be642a02fe0691cf3f68b3de6bed1edf216623b721a2c8effcb17441',
    fee: 10000,
    minimumLiquidity: '3919866914461818'
  },
  {
    symbol: 'FUTU',
    assetId:
      '0x000000000000000000000000000000002e3b98468b2d49bea9b69a2b92228fa6',
    stockToken: '0xeB30663bDFf0622Ef4e4E5cBb4E975F19f33f51D',
    pool: '0xb3E2fb8e10AF6C9FDD7F2D31CEa79927a9dBfcf6',
    poolCodeHash:
      '0x8a6acdb99e220349d8e8453af2576b07feaf6292d0858d3f828614e14cdc0acf',
    fee: 10000,
    minimumLiquidity: '1444719816238759'
  },
  {
    symbol: 'TSM',
    assetId:
      '0x000000000000000000000000000000002e890a0884474abd86ba66b19722e827',
    stockToken: '0x58FfE4a942d3885bAa22D7520691F611EF09e7AA',
    pool: '0x07e8Ea83D4C1340774c8965125e26e12bf943bf1',
    poolCodeHash:
      '0x9a0e0901506a63113bfb88bbdaa2ae5ae63be3039fdfc627e37b83d15f8aafbb',
    fee: 10000,
    minimumLiquidity: '1093992249210211'
  },
  {
    symbol: 'NU',
    assetId:
      '0x000000000000000000000000000000002ea76ec420fa43ab81d6734184f7058a',
    stockToken: '0x408c14038a04f7bD235329E26d2bf569ee20e250',
    pool: '0xb6d047637151f6De1d02028acdd187Aa9cb7AFE3',
    poolCodeHash:
      '0x188a5e73a57fa5cb01c239b48a23c0ca286d2fd7b327d4ec4050a31bc38ae01b',
    fee: 10000,
    minimumLiquidity: '4119742330178234'
  },
  {
    symbol: 'RGTI',
    assetId:
      '0x0000000000000000000000000000000031a6c09d095b4d49b4155de0040da68f',
    stockToken: '0x284358abc07F9359f19f4b5b4aC91901Be2597Ba',
    pool: '0xb549D4EaF467277E48Aa350f216e413DF8c8BA12',
    poolCodeHash:
      '0xd0d1319cce9fdd11d816bf14ec85d0e724161661c47e5b3db2b0044bbaf4e8ad',
    fee: 10000,
    minimumLiquidity: '3313065543104173'
  },
  {
    symbol: 'TTWO',
    assetId:
      '0x0000000000000000000000000000000032d0504fcc1a48ff8ac9b29185578559',
    stockToken: '0x5e81213613b6B86EaB4c6c50d718d34359459786',
    pool: '0x0889178E5cf9408EAD5D0D1e8c6Ff29e113388AF',
    poolCodeHash:
      '0xbb4ed0925f528dc26fdc16b5315fb10e11ff6f508ba8b59eb1fd9d33e2e51bb2',
    fee: 10000,
    minimumLiquidity: '1180712061978311'
  },
  {
    symbol: 'TSEM',
    assetId:
      '0x0000000000000000000000000000000036e64f28008640f9ab10ed949faf23b2',
    stockToken: '0x89776d4Cd68193597A2fC132cfaC1fDe36CCeA8a',
    pool: '0x350051ec863739E4875F255e760Ad3514c10f110',
    poolCodeHash:
      '0x711cb5e522d49b36555da4053573bddfc0aef9cedf3b1d43672ee4f1b12a1f04',
    fee: 10000,
    minimumLiquidity: '1089938964244560'
  },
  {
    symbol: 'GLW',
    assetId:
      '0x0000000000000000000000000000000040b2153b3d3d4715b8d22a15ba1acff2',
    stockToken: '0x7c04E6A3368F2A1DE3874f0e80d2e0A1a9915da6',
    pool: '0x5f15120B65498573Dd0770F92646077A76B60724',
    poolCodeHash:
      '0x9b496e780849ebfcbf706a063ce3ced72619b61c4755dc9f7ab41dbf62d1fd08',
    fee: 10000,
    minimumLiquidity: '958808321482626'
  },
  {
    symbol: 'BA',
    assetId:
      '0x0000000000000000000000000000000047129a8e0f8f4091841e4004bfa08013',
    stockToken: '0x4D21483a44Bf67a86b77E3dA301411880797D452',
    pool: '0xbf3904cAd0E63a4796CF806C21f2C1528B8eBE06',
    poolCodeHash:
      '0x31ec5d9061dce364c45a55bb4212ade520dbda8be5a8b01fd8f177c163d0d13a',
    fee: 10000,
    minimumLiquidity: '1216668272677037'
  },
  {
    symbol: 'INTU',
    assetId:
      '0x00000000000000000000000000000000482927a418d1476c8ee89e119bf61fc7',
    stockToken: '0x56d23beE5f41A7120170b0c603Dae30128e460e9',
    pool: '0x235B2650E67570Ef3bFd0b3024fc0Ed0B0b24245',
    poolCodeHash:
      '0xda88be50fea28b5db98a0bf0bbddeaf1ee1cc0c05196525885b66baaca6e5dce',
    fee: 10000,
    minimumLiquidity: '1123130862853154'
  },
  {
    symbol: 'AMZN',
    assetId:
      '0x000000000000000000000000000000004f508d5e2a7042299694d85c2f362ad2',
    stockToken: '0x12f190a9F9d7D37a250758b26824B97CE941bF54',
    pool: '0x8AC92DA74AB5F3b1d024Dc1943Ad7e15Dc4179Ef',
    poolCodeHash:
      '0x191671d26bc1c6db2d6313ed04651a5c23d04c93efdad353a8dd6ff0adf2692a',
    fee: 3000,
    minimumLiquidity: '767097461627072'
  },
  {
    symbol: 'NFLX',
    assetId:
      '0x00000000000000000000000000000000500f14b2a92f44d6998e0e2b9cc9387e',
    stockToken: '0xE0444EF8BF4eD74f74FD73686e2ddF4C1c5591E8',
    pool: '0xeA75eA625d83aE276b9ae8B0A3dC205916EE65cF',
    poolCodeHash:
      '0xbba4a443b7b97a230ec55d46e1c56d1988ba41d1ceae6badf5f723384448022b',
    fee: 10000,
    minimumLiquidity: '2129928052113726'
  },
  {
    symbol: 'SGOV',
    assetId:
      '0x000000000000000000000000000000005f7e82ad6e4c4b60ba76497863fe4a67',
    stockToken: '0x92FD66527192E3e61d4DDd13322Aa222DE86F9B5',
    pool: '0xfAb520051f96F4D2a32c22B6a3dD7fFfdf231bFe',
    poolCodeHash:
      '0x93219e05cf394c802a6969936f858648aa26d3670da87fb7aa8f27493c2cc06e',
    fee: 3000,
    minimumLiquidity: '1658823839037399'
  },
  {
    symbol: 'IREN',
    assetId:
      '0x00000000000000000000000000000000612c7fa7477f4f21b3a425f180cffd86',
    stockToken: '0xF0AB0c93bE6F41369d302e55db1A96b3c430212D',
    pool: '0x0dBe9EEEa89C6EF5cd2ffCDF800E6f2548524cDB',
    poolCodeHash:
      '0xfca08f102a3b98a8298b75726802f260ecdb431bcfa2a049863a418aa1069ed5',
    fee: 10000,
    minimumLiquidity: '2575590173465646'
  },
  {
    symbol: 'CLSK',
    assetId:
      '0x00000000000000000000000000000000730835cf25474184af89c27075a82be1',
    stockToken: '0xcBB95BBF36099d34dA091dc6Fa6F49EfA257Cee3',
    pool: '0xf58a091afD28F26e7E2a60803e6Dfb5A8e451021',
    poolCodeHash:
      '0xf4761053fa1eaaa3fb44cddc2384effe4d319c205537dc435f7e096d9764f9de',
    fee: 10000,
    minimumLiquidity: '3625054805798533'
  },
  {
    symbol: 'ASTS',
    assetId:
      '0x00000000000000000000000000000000778bc606b4504ca0babd4e171d5262ee',
    stockToken: '0x1AF6446f07eb1d97c546AFC8c9544cBDF3AD5137',
    pool: '0xB4C19C79b22310B5fB70959C3490149638E7bd14',
    poolCodeHash:
      '0x0dd2af9c03110b17ec2891fd93b97d1dfb86755e29b278474de781b884b2511a',
    fee: 10000,
    minimumLiquidity: '1782300427073291'
  },
  {
    symbol: 'EWY',
    assetId:
      '0x000000000000000000000000000000008a8710f26e424b2dbc1f6b5de9f267b8',
    stockToken: '0x7f0aBeF0C07280F82c6a08ead09dEd6BAE2C13Fc',
    pool: '0x23A254C637Ef0F13F6259586f059FFf52b89ed6b',
    poolCodeHash:
      '0x1984460d1c2ef954814600ed04706933494ac4e592f871d96f38ed3cf9322c39',
    fee: 10000,
    minimumLiquidity: '1007964955591939'
  },
  {
    symbol: 'XLK',
    assetId:
      '0x000000000000000000000000000000008ffcea951a5b43138e764a75e22284f9',
    stockToken: '0x15Cd20759CE7F3285c29A319dE2D1A2e098c6f43',
    pool: '0xe20463635cEEEA8E30A315FFc4D4e81c80E53147',
    poolCodeHash:
      '0x4e1583469973bd5e030f2595deba8e0ef46d0b281d7514912f67315456e83a94',
    fee: 10000,
    minimumLiquidity: '1331241145563962'
  },
  {
    symbol: 'NVDA',
    assetId:
      '0x00000000000000000000000000000000915f477416294f5099a5e0e09f327ce5',
    stockToken: '0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC',
    pool: '0xd4EB21209C4D6093f80B5b84f5C45cc093EA14a3',
    poolCodeHash:
      '0x20fbed0e49e9ac176e3220dc3c96a9b47d33c5f2b468f180afd7ff5ae00d4a8e',
    fee: 500,
    minimumLiquidity: '315448699270594944'
  },
  {
    symbol: 'QUBT',
    assetId:
      '0x000000000000000000000000000000009448faa0b7c14ea798a7787a8cb9db5a',
    stockToken: '0x59818904ab4cE163b3cE4FfB64f2D6Ca02c434B4',
    pool: '0x2E2a857C08aD6C09f1d1EC4FDB4Cc7cd06cF17f4',
    poolCodeHash:
      '0x5508b47e49f0c51d2aeb74d750bc4878dce6fb7cf7322fe6991bf3e93f2eb0ae',
    fee: 10000,
    minimumLiquidity: '5847637328341340'
  },
  {
    symbol: 'USO',
    assetId:
      '0x00000000000000000000000000000000949bd039a8ae465d9cf9336068188b55',
    stockToken: '0xa30FA36Db767ad9eD3f7a60fC79526fB4d56D344',
    pool: '0x02175608F1b5E6b5ed221cCFdC7Be197D111D915',
    poolCodeHash:
      '0x880fe760a81feb1fe9ba980e4c3a79a3d7c0a1425193d0b64b42d21d122bebc1',
    fee: 3000,
    minimumLiquidity: '66456290425562'
  },
  {
    symbol: 'F',
    assetId:
      '0x00000000000000000000000000000000952cedaaab6e4593b884e68a4efbf481',
    stockToken: '0x25C288E6D899b9BC30160965aD9644c67e73bE0C',
    pool: '0x01948e834623aA859ffDC0D299dD15e7C9D7486F',
    poolCodeHash:
      '0x26cf39b5ad03a19d37d917f0844a4b0bbd98039669f6d0eb180fc0f12521d577',
    fee: 10000,
    minimumLiquidity: '3810905813473660'
  },
  {
    symbol: 'ZS',
    assetId:
      '0x00000000000000000000000000000000968cee5f446f422d876c7661ff20b373',
    stockToken: '0x7dc013eB55e436f30d7ED1AFE4E36d6e45e3c3f7',
    pool: '0xdF9A23295D5D66E8066370CeA9349DEf9CcafDAe',
    poolCodeHash:
      '0x0ae55ce95046803395cb83d78db9a4460d2e065f426373d622757ead8fd503a3',
    fee: 10000,
    minimumLiquidity: '1625965348317253'
  },
  {
    symbol: 'XOM',
    assetId:
      '0x0000000000000000000000000000000098d983331a5245e98847e635b93eb920',
    stockToken: '0xf9B46d3D1B22199D4D1025a9cEDB540A33F1a2d5',
    pool: '0x6aF79a2c154E7EeA9c87B38617D5f0B598B690FB',
    poolCodeHash:
      '0x70bc9263469f88528ce9c8558bdbd563d3b9eb070483fa7a918eea6f470ab53c',
    fee: 10000,
    minimumLiquidity: '1546669948950204'
  },
  {
    symbol: 'NBIS',
    assetId:
      '0x00000000000000000000000000000000994b82ab24514d439fccc87156df35f9',
    stockToken: '0x9D9c6684F596F66a64C030B93A886D51Fd4D7931',
    pool: '0x0DDA7C6A2ccE72aBbFA88394aFe407fF98417448',
    poolCodeHash:
      '0x7f7c091140e2ad9edf89303bf44f9ce45d9e295ea9ee1d70b918d819314e5d63',
    fee: 10000,
    minimumLiquidity: '1123130862853154'
  },
  {
    symbol: 'POET',
    assetId:
      '0x00000000000000000000000000000000a20e50a9f81946d58dafdad20661ec10',
    stockToken: '0xcf6B2D875361be807EAfa57458c80f28521F9333',
    pool: '0xa1C781ed62AC2d0283f50fF5A843647a56ddd80a',
    poolCodeHash:
      '0x9f821d42657dcefaf062979394ced2b6249fdf9a665edc04f04a036de4416e07',
    fee: 10000,
    minimumLiquidity: '5618359425021822'
  },
  {
    symbol: 'AAOI',
    assetId:
      '0x00000000000000000000000000000000a47bbc4c8a0b4f44a6d1aff3242b3088',
    stockToken: '0x521Cf887E6531c6F667b5BC4D896E5d9bfE8EB2E',
    pool: '0x078c1690865964838Ae346077046750846a552D1',
    poolCodeHash:
      '0x2ff0922f2fb040413ea3cae68097d7bdf95e7dbcede8fd2013810f05bfab9ab8',
    fee: 10000,
    minimumLiquidity: '1231118866459259'
  },
  {
    symbol: 'AMAT',
    assetId:
      '0x00000000000000000000000000000000a98d1e2ff1ea4e54a538680595585902',
    stockToken: '0x36046893810a7E7fCE501229d57dc3FC8c8716d0',
    pool: '0xa255bAfB65F9c79047EC74814e456e53713C8Cb3',
    poolCodeHash:
      '0xf056c9ca338bd32e98e52a276c81825fa19808cc04ee4bd7e0b61322f0922ca3',
    fee: 10000,
    minimumLiquidity: '709030451909061'
  },
  {
    symbol: 'MRVL',
    assetId:
      '0x00000000000000000000000000000000aa33b104a54c4de08cc929fb8e8af349',
    stockToken: '0x62fd0668e10D8B72339BE2DCF7643001688ff13B',
    pool: '0x06cc0b96Be1fa1d754CE2e1228F5d8c616F795b0',
    poolCodeHash:
      '0xab8ca0642a9def934ab4dc7aac1c77d14b0a4f5cdb25fdebb20cc518ec7a482b',
    fee: 10000,
    minimumLiquidity: '31300650900576'
  },
  {
    symbol: 'LLY',
    assetId:
      '0x00000000000000000000000000000000ac7debdd1135468e9b6a35678f81bb28',
    stockToken: '0x8005d266423c7ea827372c9c864491e5786600ea',
    pool: '0xF4274130137eeE20bAD928B593d992716516CEB9',
    poolCodeHash:
      '0xb3622434bf25244f4b1a0c9bbb2485338ddc4a237193b339c598dd12d1fabb84',
    fee: 10000,
    minimumLiquidity: '535881189533900'
  },
  {
    symbol: 'QCOM',
    assetId:
      '0x00000000000000000000000000000000ad4edb65cfed4b93a3f768502f7ac2b2',
    stockToken: '0x0f17206447090e464C277571124dD2688E48AEA9',
    pool: '0xFf3aB07DD9C241a72D42b3841814bF800494607a',
    poolCodeHash:
      '0x8710465a54f43dd9f0462c577965a1a555defa8c30f60fdd9c638bfc3ecb121d',
    fee: 10000,
    minimumLiquidity: '1241245360989913'
  },
  {
    symbol: 'IONQ',
    assetId:
      '0x00000000000000000000000000000000b6f6e756b7ff46b88238c18d0bc07fd4',
    stockToken: '0x558378E000D634A36593E338eBacdd6207640EfE',
    pool: '0xbc44b11f569d3FEEd9B4088F5A3fC569D2E3c77F',
    poolCodeHash:
      '0x6d02a6ed3b5e53b7cdd8447c40a01f7faf5393cb6db3d34f183b9e7ab0a31f6c',
    fee: 10000,
    minimumLiquidity: '2524592595435981'
  },
  {
    symbol: 'SHOP',
    assetId:
      '0x00000000000000000000000000000000b82496d605ca4b019c9200daa049f52f',
    stockToken: '0xF53F66751B1Eff985311b693531E3290F600c410',
    pool: '0x18A1aFa849A6940870c2163B7ECBCC85d455Ad99',
    poolCodeHash:
      '0xe2e519b3c8c2601acb7c46c7a055dac65cdcd5a9d0b288602faba66934bcf5a7',
    fee: 10000,
    minimumLiquidity: '1347052542518037'
  },
  {
    symbol: 'NVTS',
    assetId:
      '0x00000000000000000000000000000000b9e9686fc0904e87aef5134b823020e3',
    stockToken: '0xbE6702d7b70315376dC48a3293f24f0982F86386',
    pool: '0xa6DB97Fb3e2Dcb5De6eC43B04bE6AA151905DC17',
    poolCodeHash:
      '0xa1446e116b85af23f374b400626590303b4bfb02813a120330e4536151390ed2',
    fee: 10000,
    minimumLiquidity: '4246324151245128'
  },
  {
    symbol: 'UMC',
    assetId:
      '0x00000000000000000000000000000000bb970311792440cebde7cef41f80d446',
    stockToken: '0x0E6e67Ba88e7b5d9B67636A215c76779B948dE79',
    pool: '0xD95a760934ddf6818176d51c12e89520DD7bAC44',
    poolCodeHash:
      '0xd5824fc266d998de9b4184516ce96c956b3ea360dfd0590a1647d0b7988d36d8',
    fee: 10000,
    minimumLiquidity: '3442039599098854'
  },
  {
    symbol: 'INOD',
    assetId:
      '0x00000000000000000000000000000000c23820045b544bafbdc0dd622098fcc3',
    stockToken: '0xf1953DAB6FaD537488d5A022361FfAa8B4c95eC6',
    pool: '0x47ec01141EA4D6325908bc5291a981b17eF2daD6',
    poolCodeHash:
      '0xf3a7da7ad0c62c4c76450e923b29538b06159050e7e1b1d2205b4655b462c167',
    fee: 10000,
    minimumLiquidity: '2108735968190319'
  },
  {
    symbol: 'AAPL',
    assetId:
      '0x00000000000000000000000000000000c2425be3658540dd8e2424cbf3c5c649',
    stockToken: '0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9',
    pool: '0x3714aa8105DE1f384481B425788Af413748C1837',
    poolCodeHash:
      '0xbfd87c8d0cefba96b4a4d135805e36ff724f39ca44e40e6342c5c801e47d83c7',
    fee: 10000,
    minimumLiquidity: '209512560165165'
  },
  {
    symbol: 'PENG',
    assetId:
      '0x00000000000000000000000000000000c6257ac357d34120ba22c2589ba17cc9',
    stockToken: '0x9b23573b156B52565012F5cE02CDF60AFBaa70Be',
    pool: '0x10508F818e05193eFd10A5AD360441067892551F',
    poolCodeHash:
      '0x7d680622fb51c7a2da6748b5db34624c281a7436e8ab4da7af6ad5df9ea08208',
    fee: 10000,
    minimumLiquidity: '2216847631490435'
  },
  {
    symbol: 'LUNR',
    assetId:
      '0x00000000000000000000000000000000c8fa21fd16c744c9ac5c7f5a60ca433a',
    stockToken: '0xa5D4968421bA94814Be3B136b15cf422101aC1a3',
    pool: '0xEd48CCb8d9BB86c7E039b153C53CB1A1d8bE85E5',
    poolCodeHash:
      '0x417863e74ea665eed6708e19f730c6aa3ccc7a53ce2b63f6e106787789199b02',
    fee: 10000,
    minimumLiquidity: '4162245461446826'
  },
  {
    symbol: 'MSTR',
    assetId:
      '0x00000000000000000000000000000000c91ba6e57a1c493f99cae2174e43c86e',
    stockToken: '0xec262a75e413fAfD0dF80480274532C79D42da09',
    pool: '0x17578C0e0D15da44f31677263114F71aE76653EA',
    poolCodeHash:
      '0x86bf39b3c9ba461925d3aea70fceafacdbc8d8f9c147eaa19b13c0f07e1d9fc6',
    fee: 10000,
    minimumLiquidity: '56220890573864'
  },
  {
    symbol: 'TSLA',
    assetId:
      '0x00000000000000000000000000000000cfece3244ea34bb29414dd9488b32d9f',
    stockToken: '0x322F0929c4625eD5bAd873c95208D54E1c003b2d',
    pool: '0xf4ACdAEEB7022862A763C9B1B885e11191c889E3',
    poolCodeHash:
      '0x3051864bf6341e841e6ee2a1bd7f5e5fe03b8f5ff633e02e00c6d13923b8ec19',
    fee: 3000,
    minimumLiquidity: '451795601585016'
  },
  {
    symbol: 'XNDU',
    assetId:
      '0x00000000000000000000000000000000d491ee29c5564368830ce787289dcae8',
    stockToken: '0xA8eB3BCcbf2017eE7CBfb652eB51CF2E1B153289',
    pool: '0x69174bFCFAcaDfB056982C88c351549ef6308213',
    poolCodeHash:
      '0xa6afd459f0262d55281fa79b5eb8da463c4a300f010ea2b6514d1d920a0f3dc7',
    fee: 10000,
    minimumLiquidity: '5186420169369314'
  },
  {
    symbol: 'RDW',
    assetId:
      '0x00000000000000000000000000000000d6571fe1a63748a4b7b79b37612dc9b8',
    stockToken: '0x92Ef19E82bD8fF36661DE838D5eaE7e5CEF0EfFE',
    pool: '0x71E15C0Ed50142C772beE6195c936F04E4696F5d',
    poolCodeHash:
      '0xfa453756860917fcecbb068688dbe627ed0c206a2cfa52b813b4af5a2824bed8',
    fee: 10000,
    minimumLiquidity: '5562458595729128'
  },
  {
    symbol: 'FLNC',
    assetId:
      '0x00000000000000000000000000000000dceece67a8c740f180047f65ccb4c44a',
    stockToken: '0x282e87451E10fA6679BC7D76C69BE44cD3fC777C',
    pool: '0xcACD42C86E2D79b48a5E02b1Ca36e0806cc95955',
    poolCodeHash:
      '0x6fd0070def9a5776cd95a6b6ca7810646a81e1ae0318bafc79e4407688772d01',
    fee: 10000,
    minimumLiquidity: '4079831558844793'
  },
  {
    symbol: 'SLV',
    assetId:
      '0x00000000000000000000000000000000ddf030d4e25046cab85b3d8c7cd86553',
    stockToken: '0x411eFb0E7f985935DAec3D4C3ebaEa0d0AD7D89f',
    pool: '0x0Fa7BC480885DCf58Ad2ef63eC7289cF2481D51c',
    poolCodeHash:
      '0x616769c0e4ea2009f91c658053ca6828092c356ec7b3b2bf0750be971fdeb98f',
    fee: 10000,
    minimumLiquidity: '23116132614762280'
  },
  {
    symbol: 'SOFI',
    assetId:
      '0x00000000000000000000000000000000df2cb1370b1b41a8b896a706fefae931',
    stockToken: '0x98E75885157C80992A8D41b696D8c9C6Fb30A926',
    pool: '0xEA9368e1c88bCe7F04D16919eB131778A0dF826a',
    poolCodeHash:
      '0x8109d8ad114ad003a60e965a091b8566d16e71a46b5a0f8e1a2aa8c7a0c812e8',
    fee: 10000,
    minimumLiquidity: '4332101257473618'
  },
  {
    symbol: 'COST',
    assetId:
      '0x00000000000000000000000000000000e0e44220991548d0b030699e3062c2a7',
    stockToken: '0x4EA005168D7F09a7A0Ba9D1DEf21a479950E44C2',
    pool: '0xdb073638f94A384b8B7a647d73274deCAC9E7cA5',
    poolCodeHash:
      '0xf7a0eb8c92adb9fd6f9e36c40d6ab42aa96497f47cc6f4f6983bd1c6ac8b2e59',
    fee: 10000,
    minimumLiquidity: '586385830824125'
  },
  {
    symbol: 'SPMO',
    assetId:
      '0x00000000000000000000000000000000eefd305f8fd04bdb882b158b0b30d776',
    stockToken: '0xAd622320e520de39e72d41EF07438C3Fd3354875',
    pool: '0x727C8A9e0da8Bb21bE322D2Bb5D891b126143b8C',
    poolCodeHash:
      '0xc736e14b8d45d445595f4cda38226108fc99c1a45fe7c59cd9cac9d8db800324',
    fee: 10000,
    minimumLiquidity: '1427762022996880'
  },
  {
    symbol: 'SOXX',
    assetId:
      '0x00000000000000000000000000000000f379ff90efb54b4cb6280fc923e38926',
    stockToken: '0x75742c18BC1f1C5c5f448f4C9D9C6F66dafAAa38',
    pool: '0x563a3154BC09d2a2364b9a2A5766148F4e89be77',
    poolCodeHash:
      '0x802c76ae435f0714466006fac84b95c99a65068fc06306ec90b1f2d486792b5a',
    fee: 10000,
    minimumLiquidity: '723353093852165'
  },
  {
    symbol: 'ASML',
    assetId:
      '0x00000000000000000000000000000000f6e013126d524981acc9df053b0c19ea',
    stockToken: '0x47F93d52cBeC7C6D2CfC080e154002370a60dAEA',
    pool: '0xedb22516B14Eb2d1C86927Db373B0E8bF70F5cD1',
    poolCodeHash:
      '0x4d7a9766c274a7178472172fd7890a90d92d0f0c64fdf23dc434fc7b9a7b777a',
    fee: 10000,
    minimumLiquidity: '489348352780457'
  },
  {
    symbol: 'MDB',
    assetId:
      '0x00000000000000000000000000000000f92f60961bbe43028a23a3d52174b320',
    stockToken: '0xDdf2266b79abf0B48898959B0ed6E6adf512be74',
    pool: '0x2bb3E8b0406eE84646eeA60dF2c249E07aa473c8',
    poolCodeHash:
      '0xe93e3cf19b96d7e016465c8646c222fa95a024f4bafba643f6f14cff5d98e755',
    fee: 10000,
    minimumLiquidity: '1047203940432964'
  }
] as const satisfies readonly RawMarket[];

function createMarket(raw: RawMarket): ApprovedStockTokenUniswapMarket {
  const poolBinding: TrackBUniswapV3PoolBinding = Object.freeze({
    assetId: raw.assetId,
    chainId: 4663,
    stockToken: raw.stockToken,
    stockTokenCodeHash,
    stockTokenDecimals: 18,
    usdG: approvedAaplUniswapV3Config.usdG,
    usdGCodeHash: approvedAaplUniswapV3Config.usdGCodeHash,
    usdGDecimals: 6,
    pool: raw.pool,
    poolCodeHash: raw.poolCodeHash,
    fee: raw.fee,
    minimumLiquidity: raw.minimumLiquidity,
    maximumPriceImpactBps: 100
  });
  const config: UniswapV3TrackBConfig = Object.freeze({
    ...approvedAaplUniswapV3Config,
    pool: raw.pool,
    poolCodeHash: raw.poolCodeHash,
    stockToken: raw.stockToken,
    stockTokenCodeHash,
    fee: raw.fee,
    minimumLiquidity: raw.minimumLiquidity,
    maximumPriceImpactBps: 100
  });
  return Object.freeze({
    symbol: raw.symbol,
    assetId: raw.assetId,
    poolBinding,
    config,
    policy: createApprovedStockTokenTrackBPolicy({
      assetId: raw.assetId,
      assetContract: raw.stockToken
    })
  });
}

export const approvedStockTokenUniswapMarkets = Object.freeze(
  rawMarkets.map(createMarket)
);

const marketsByAssetId = new Map(
  approvedStockTokenUniswapMarkets.map((market) => [
    market.assetId.toLowerCase(),
    market
  ])
);

export function approvedStockTokenUniswapMarketForAsset(
  assetId: string
): ApprovedStockTokenUniswapMarket | undefined {
  return marketsByAssetId.get(assetId.toLowerCase());
}
