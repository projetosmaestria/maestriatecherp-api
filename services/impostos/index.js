/*
 * Serviço único de cálculo de impostos do SAXWeb (plano: docs/plano_calculo_impostos.md).
 *
 *   const { CalculadoraImpostos, motor } = require('../../services/impostos');
 *
 *   // calcular direto (somente leitura; não grava mvto_tributos nem pro_orca: quem grava usa o resultado)
 *   const resultado = await new CalculadoraImpostos().calcularDocumento(corpoDoPostImposto);
 *
 *   // escolher o motor da empresa (delphi | comparar | node), como o POST /pedido/imposto faz
 *   const resultado = await motor.calcular(corpoDoPostImposto, chamarServicoDoDesktop);
 */
const bancoEmpresa = require('../../utils/banco_empresa');
const { CalculadoraImpostos } = require('./calculadora');
const { ErroImposto } = require('./contexto');
const { criarMotor } = require('./motor');
const { compararResultados } = require('./comparar');
const dinheiro = require('./dinheiro');

const motor = criarMotor({ config: (nome) => bancoEmpresa.config(nome), prefixo: () => bancoEmpresa.prefixo() });

module.exports = { CalculadoraImpostos, ErroImposto, motor, criarMotor, compararResultados, dinheiro };
