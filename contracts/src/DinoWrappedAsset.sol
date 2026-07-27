// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "./EconomicTypes.sol";

contract DinoWrappedAsset {
    string public constant name = "PROJECT DINO Wrapped Asset";
    string public constant symbol = "dWRAP";

    EconomicTypes.Environment public immutable environment;
    uint256 public immutable chainId;
    uint8 public immutable decimals;
    address public immutable vault;
    address public immutable approvedRouter;
    address public immutable venueCustodyA;
    address public immutable venueCustodyB;

    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    error UnauthorizedCaller();
    error UnsupportedMovement();
    error UnsupportedSpender();
    error UnsafeAllowanceTransition();
    error InvalidMovement();

    event Approval(address indexed owner, address indexed spender, uint256 amount);
    event Transfer(address indexed from, address indexed to, uint256 amount);

    modifier onlyVault() {
        if (msg.sender != vault) revert UnauthorizedCaller();
        _;
    }

    modifier currentChain() {
        EconomicTypes.requireCurrentChain(environment);
        _;
    }

    constructor(
        EconomicTypes.Environment environment_,
        uint8 decimals_,
        address vault_,
        address approvedRouter_,
        address venueCustodyA_,
        address venueCustodyB_
    ) {
        chainId = EconomicTypes.requireCurrentChain(environment_);
        if (
            vault_ == address(0) || approvedRouter_ == address(0) || venueCustodyA_ == address(0)
                || venueCustodyB_ == address(0)
        ) revert EconomicTypes.ZeroAddress();
        if (
            vault_ == approvedRouter_ || vault_ == venueCustodyA_ || vault_ == venueCustodyB_
                || approvedRouter_ == venueCustodyA_ || approvedRouter_ == venueCustodyB_
                || venueCustodyA_ == venueCustodyB_
        ) revert EconomicTypes.AddressConflict();
        environment = environment_;
        decimals = decimals_;
        vault = vault_;
        approvedRouter = approvedRouter_;
        venueCustodyA = venueCustodyA_;
        venueCustodyB = venueCustodyB_;
    }

    function mint(address wallet, uint256 amount) external currentChain onlyVault {
        if (wallet == address(0) || amount == 0) revert InvalidMovement();
        totalSupply += amount;
        balanceOf[wallet] += amount;
        emit Transfer(address(0), wallet, amount);
    }

    function burn(address wallet, uint256 amount) external currentChain onlyVault {
        if (wallet == address(0) || amount == 0 || balanceOf[wallet] < amount) revert InvalidMovement();
        balanceOf[wallet] -= amount;
        totalSupply -= amount;
        emit Transfer(wallet, address(0), amount);
    }

    function transfer(address, uint256) external view currentChain returns (bool) {
        revert UnsupportedMovement();
    }

    function approve(address spender, uint256 amount) external currentChain returns (bool) {
        if (spender != approvedRouter) revert UnsupportedSpender();
        uint256 current = allowance[msg.sender][spender];
        if (current != 0 && amount != 0) revert UnsafeAllowanceTransition();
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external currentChain returns (bool) {
        if (msg.sender != approvedRouter) revert UnauthorizedCaller();
        bool fromVenue = from == venueCustodyA || from == venueCustodyB;
        bool toVenue = to == venueCustodyA || to == venueCustodyB;
        if (from == address(0) || to == address(0) || from == to || fromVenue == toVenue || amount == 0) {
            revert UnsupportedMovement();
        }
        uint256 available = allowance[from][msg.sender];
        if (available < amount || balanceOf[from] < amount) revert InvalidMovement();
        allowance[from][msg.sender] = available - amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
        return true;
    }
}
