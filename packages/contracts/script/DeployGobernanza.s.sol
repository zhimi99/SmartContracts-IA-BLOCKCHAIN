// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.29;

import {Script} from "forge-std/Script.sol";
import {AccessManager} from "@openzeppelin/contracts/access/manager/AccessManager.sol";
import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";
import {SchemaRegistry} from "@ethereum-attestation-service/eas-contracts/contracts/SchemaRegistry.sol";
import {ISchemaRegistry} from "@ethereum-attestation-service/eas-contracts/contracts/ISchemaRegistry.sol";
import {EAS} from "@ethereum-attestation-service/eas-contracts/contracts/EAS.sol";
import {
    ISchemaResolver
} from "@ethereum-attestation-service/eas-contracts/contracts/resolver/ISchemaResolver.sol";
import {GuaranteeToken} from "../src/GuaranteeToken.sol";
import {LeaseManager} from "../src/LeaseManager.sol";
import {OracleAttesterResolver} from "../src/OracleAttesterResolver.sol";
import {Roles} from "../src/Roles.sol";

/// @title Despliegue del módulo de gobernanza
/// @notice Despliega AccessManager, EAS con el esquema DocumentoValidado, el token de garantía y el
///         LeaseManager detrás de un proxy UUPS, y configura los permisos de la matriz de gobernanza.
/// @dev    Uso: BEMANI_ADMIN=0x... ORACLE_ADDRESS=0x... forge script script/DeployGobernanza.s.sol \
///         --rpc-url $BESU_RPC_URL --broadcast --private-key $DEPLOYER_KEY
contract DeployGobernanza is Script {
    string public constant DOCUMENT_SCHEMA =
        "bytes32 docHash,uint8 docType,uint16 score,bytes32 modelVersion";

    struct Deployment {
        AccessManager manager;
        SchemaRegistry schemaRegistry;
        EAS eas;
        OracleAttesterResolver resolver;
        bytes32 documentSchema;
        GuaranteeToken guaranteeToken;
        LeaseManager leaseManager;
    }

    function run() external returns (Deployment memory d) {
        address admin = vm.envAddress("BEMANI_ADMIN");
        address oracle = vm.envAddress("ORACLE_ADDRESS");
        (, address deployer,) = vm.readCallers();

        vm.startBroadcast();
        d = deploy(deployer, admin, oracle);
        vm.stopBroadcast();

        _writeDeployment(d);
    }

    /// @param deployer Cuenta que envía las transacciones; administra temporalmente el AccessManager
    ///        y renuncia a ese rol al final si no es el administrador BEMANI.
    function deploy(address deployer, address admin, address oracle) public returns (Deployment memory d) {
        d.manager = new AccessManager(deployer);
        d.schemaRegistry = new SchemaRegistry();
        d.eas = new EAS(ISchemaRegistry(address(d.schemaRegistry)));
        d.resolver = new OracleAttesterResolver(d.eas, d.manager);
        d.documentSchema =
            d.schemaRegistry.register(DOCUMENT_SCHEMA, ISchemaResolver(address(d.resolver)), true);
        d.guaranteeToken = new GuaranteeToken(address(d.manager));

        LeaseManager implementation = new LeaseManager();
        bytes memory init = abi.encodeCall(
            LeaseManager.initialize, (address(d.manager), d.eas, d.documentSchema, d.guaranteeToken)
        );
        d.leaseManager = LeaseManager(address(new ERC1967Proxy(address(implementation), init)));

        _configureRoles(d, oracle);
        _handOverAdmin(d.manager, deployer, admin);
    }

    function _configureRoles(Deployment memory d, address oracle) private {
        d.manager.labelRole(Roles.ORACLE, "ORACLE");
        d.manager.labelRole(Roles.GUARANTEE_MINTER, "GUARANTEE_MINTER");
        d.manager.grantRole(Roles.ORACLE, oracle, 0);
        d.manager.grantRole(Roles.GUARANTEE_MINTER, address(d.leaseManager), 0);

        bytes4[] memory mintSelectors = new bytes4[](1);
        mintSelectors[0] = GuaranteeToken.mint.selector;
        d.manager.setTargetFunctionRole(address(d.guaranteeToken), mintSelectors, Roles.GUARANTEE_MINTER);

        bytes4[] memory oracleSelectors = new bytes4[](7);
        oracleSelectors[0] = LeaseManager.createLease.selector;
        oracleSelectors[1] = LeaseManager.sign.selector;
        oracleSelectors[2] = LeaseManager.activate.selector;
        oracleSelectors[3] = LeaseManager.recordPayment.selector;
        oracleSelectors[4] = LeaseManager.markDelinquent.selector;
        oracleSelectors[5] = LeaseManager.settleDebt.selector;
        oracleSelectors[6] = LeaseManager.terminate.selector;
        d.manager.setTargetFunctionRole(address(d.leaseManager), oracleSelectors, Roles.ORACLE);
        // upgradeToAndCall queda con el rol por defecto ADMIN_ROLE (Administrador BEMANI).
    }

    function _handOverAdmin(AccessManager manager, address deployer, address admin) private {
        if (admin == deployer) return;
        manager.grantRole(manager.ADMIN_ROLE(), admin, 0);
        manager.renounceRole(manager.ADMIN_ROLE(), deployer);
    }

    function _writeDeployment(Deployment memory d) private {
        string memory key = "deployment";
        vm.serializeAddress(key, "accessManager", address(d.manager));
        vm.serializeAddress(key, "schemaRegistry", address(d.schemaRegistry));
        vm.serializeAddress(key, "eas", address(d.eas));
        vm.serializeAddress(key, "resolver", address(d.resolver));
        vm.serializeBytes32(key, "documentSchema", d.documentSchema);
        vm.serializeAddress(key, "guaranteeToken", address(d.guaranteeToken));
        string memory json = vm.serializeAddress(key, "leaseManager", address(d.leaseManager));
        vm.writeJson(json, string.concat("./deployments/", vm.toString(block.chainid), ".json"));
    }
}
