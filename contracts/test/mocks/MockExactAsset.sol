// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

contract MockExactAsset {
    uint8 public decimals;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    bool public paused;
    bool public returnFalse;

    event Approval(address indexed owner, address indexed spender, uint256 amount);
    event Transfer(address indexed from, address indexed to, uint256 amount);

    constructor(uint8 decimals_) {
        decimals = decimals_;
    }

    function mint(address wallet, uint256 amount) external {
        balanceOf[wallet] += amount;
        emit Transfer(address(0), wallet, amount);
    }

    function setPaused(bool paused_) external {
        paused = paused_;
    }

    function setDecimals(uint8 decimals_) external {
        decimals = decimals_;
    }

    function setReturnFalse(bool active) external {
        returnFalse = active;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transfer(address to, uint256 amount) external virtual returns (bool) {
        if (returnFalse) return false;
        _move(msg.sender, to, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external virtual returns (bool) {
        if (returnFalse) return false;
        uint256 available = allowance[from][msg.sender];
        require(available >= amount, "allowance");
        allowance[from][msg.sender] = available - amount;
        _move(from, to, amount);
        return true;
    }

    function _move(address from, address to, uint256 amount) internal virtual {
        require(!paused, "paused");
        require(to != address(0) && balanceOf[from] >= amount, "transfer");
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
    }
}
