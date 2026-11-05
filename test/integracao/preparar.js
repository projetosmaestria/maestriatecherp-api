// globalSetup dos testes de integração: recria os bancos itbaixa_* (estrutura de demo_* ou do arquivo em
// INTEGRACAO_ESTRUTURA) e grava a base dos cenários. Com INTEGRACAO_REUSAR=1 usa os bancos como estão
// (scripts/testar_baixa.sh recria uma vez antes de rodar).
require('./ambiente');
const estrutura = require('./banco/estrutura');
const cenario = require('./banco/cenario');

module.exports = async function preparar() {
	if (process.env.INTEGRACAO_REUSAR === '1') return;
	const r = await estrutura.criar({ deArquivo: process.env.INTEGRACAO_ESTRUTURA || null });
	await cenario.gravarBase();
	console.log(`\nBancos ${r.prefixo}_* recriados em ${r.segundos}s (${r.tabela} tabelas, origem ${r.origem}).`);
};
