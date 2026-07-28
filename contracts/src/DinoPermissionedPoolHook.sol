// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

type Currency is address;
type BeforeSwapDelta is int256;

interface IHooks {}

interface IMsgSender {
    function msgSender() external view returns (address);
}

struct PoolKey {
    Currency currency0;
    Currency currency1;
    uint24 fee;
    int24 tickSpacing;
    IHooks hooks;
}

struct ModifyLiquidityParams {
    int24 tickLower;
    int24 tickUpper;
    int256 liquidityDelta;
    bytes32 salt;
}

struct SwapParams {
    bool zeroForOne;
    int256 amountSpecified;
    uint160 sqrtPriceLimitX96;
}

contract DinoPermissionedPoolHook {
    uint8 public constant SWAP_ALLOWED = 1;
    uint8 public constant LIQUIDITY_ALLOWED = 2;
    uint24 public constant POOL_FEE = 10_000;
    int24 public constant POOL_TICK_SPACING = 200;

    address public immutable poolManager;
    Currency public immutable currency0;
    Currency public immutable currency1;

    address public owner;
    address public pendingOwner;
    mapping(address account => uint8 permission) public permissions;
    mapping(address wrapper => bool allowed) public allowedWrappers;

    error InvalidConfiguration();
    error InvalidPool();
    error Unauthorized();
    error UnauthorizedWrapper();

    event OwnershipTransferStarted(address indexed previousOwner, address indexed pendingOwner);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event PermissionsUpdated(address indexed account, uint8 permissions);
    event WrapperUpdated(address indexed wrapper, bool allowed);

    constructor(
        address poolManager_,
        address owner_,
        address currency0_,
        address currency1_,
        address universalRouter_,
        address positionManager_,
        address quoter_
    ) {
        if (
            poolManager_ == address(0) || owner_ == address(0) || currency0_ == address(0)
                || currency1_ == address(0) || universalRouter_ == address(0) || positionManager_ == address(0)
                || quoter_ == address(0) || currency0_ >= currency1_ || universalRouter_ == positionManager_
                || universalRouter_ == quoter_ || positionManager_ == quoter_
        ) revert InvalidConfiguration();

        poolManager = poolManager_;
        owner = owner_;
        currency0 = Currency.wrap(currency0_);
        currency1 = Currency.wrap(currency1_);
        permissions[owner_] = SWAP_ALLOWED | LIQUIDITY_ALLOWED;
        allowedWrappers[universalRouter_] = true;
        allowedWrappers[positionManager_] = true;
        allowedWrappers[quoter_] = true;

        emit OwnershipTransferred(address(0), owner_);
        emit PermissionsUpdated(owner_, SWAP_ALLOWED | LIQUIDITY_ALLOWED);
        emit WrapperUpdated(universalRouter_, true);
        emit WrapperUpdated(positionManager_, true);
        emit WrapperUpdated(quoter_, true);
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert Unauthorized();
        _;
    }

    modifier onlyPoolManager() {
        if (msg.sender != poolManager) revert Unauthorized();
        _;
    }

    function setPermissions(address account, uint8 permission) external onlyOwner {
        if (account == address(0) || permission > (SWAP_ALLOWED | LIQUIDITY_ALLOWED)) {
            revert InvalidConfiguration();
        }
        permissions[account] = permission;
        emit PermissionsUpdated(account, permission);
    }

    function setAllowedWrapper(address wrapper, bool allowed) external onlyOwner {
        if (wrapper == address(0)) revert InvalidConfiguration();
        allowedWrappers[wrapper] = allowed;
        emit WrapperUpdated(wrapper, allowed);
    }

    function transferOwnership(address nextOwner) external onlyOwner {
        if (nextOwner == address(0) || nextOwner == owner) revert InvalidConfiguration();
        pendingOwner = nextOwner;
        emit OwnershipTransferStarted(owner, nextOwner);
    }

    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert Unauthorized();
        address previousOwner = owner;
        owner = msg.sender;
        pendingOwner = address(0);
        emit OwnershipTransferred(previousOwner, msg.sender);
    }

    function beforeInitialize(address sender, PoolKey calldata key, uint160)
        external
        view
        onlyPoolManager
        returns (bytes4)
    {
        _requirePool(key);
        if (sender != owner) revert Unauthorized();
        return this.beforeInitialize.selector;
    }

    function beforeSwap(address sender, PoolKey calldata key, SwapParams calldata, bytes calldata)
        external
        view
        onlyPoolManager
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        _requirePool(key);
        _requirePermission(sender, SWAP_ALLOWED);
        return (this.beforeSwap.selector, BeforeSwapDelta.wrap(0), 0);
    }

    function beforeAddLiquidity(
        address sender,
        PoolKey calldata key,
        ModifyLiquidityParams calldata,
        bytes calldata
    ) external view onlyPoolManager returns (bytes4) {
        _requirePool(key);
        _requirePermission(sender, LIQUIDITY_ALLOWED);
        return this.beforeAddLiquidity.selector;
    }

    function _requirePool(PoolKey calldata key) private view {
        if (
            Currency.unwrap(key.currency0) != Currency.unwrap(currency0)
                || Currency.unwrap(key.currency1) != Currency.unwrap(currency1) || key.fee != POOL_FEE
                || key.tickSpacing != POOL_TICK_SPACING || address(key.hooks) != address(this)
        ) revert InvalidPool();
    }

    function _requirePermission(address wrapper, uint8 requiredPermission) private view {
        if (!allowedWrappers[wrapper]) revert UnauthorizedWrapper();
        address account = IMsgSender(wrapper).msgSender();
        if ((permissions[account] & requiredPermission) != requiredPermission) revert Unauthorized();
    }
}
