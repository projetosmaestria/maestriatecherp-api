const fs = require('fs');
const path = require('path');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Empresas com Open Finance para as rotinas agendadas (open_finance_cron.js).
 *
 * A API não tem a lista de todas as empresas (cada uma é localizada pelo CNPJ na Xkey), e as rotinas comuns rodam só nas
 * de ROTINAS_EMPRESAS. O Open Finance precisa rodar em toda empresa com conta movimento ativa no Open Finance, então
 * esta lista guarda os CNPJs delas num arquivo da API (OPEN_FINANCE_EMPRESAS_ARQUIVO, padrão dados/open_finance_empresas.json,
 * fora do git), para valer também depois de reiniciar:
 *   - entra quando a empresa é aberta (primeira requisição dela desde que a API subiu) e tem conta Open Finance ativa,
 *     e quando uma conta é vinculada;
 *   - sai quando a rotina encontra a empresa sem nenhuma conta Open Finance ativa.
 */

const arquivo = () => process.env.OPEN_FINANCE_EMPRESAS_ARQUIVO || path.join(__dirname, '..', '..', 'dados', 'open_finance_empresas.json');

function listar() {
	try {
		const dados = JSON.parse(fs.readFileSync(arquivo(), 'utf8'));
		return Array.isArray(dados) ? dados.map(String) : [];
	} catch (e) {
		return [];
	}
}

function gravar(cnpjs) {
	try {
		fs.mkdirSync(path.dirname(arquivo()), { recursive: true });
		fs.writeFileSync(arquivo(), JSON.stringify([...new Set(cnpjs)].sort(), null, 2));
	} catch (e) {
		console.error('[Open Finance] lista de empresas:', e.message);
	}
}

/** CNPJ da empresa da requisição/rotina ('' no banco único ou sem empresa). */
function cnpjAtual() {
	try {
		if (!bancoEmpresa.multiEmpresa()) return '';
		return String((bancoEmpresa.atual() || {}).cnpj || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
	} catch (e) {
		return '';
	}
}

/** Põe (temOpenFinance = true) ou tira a empresa atual da lista. */
function marcarEmpresaAtual(temOpenFinance) {
	const cnpj = cnpjAtual();
	if (!cnpj) return;
	const lista = listar();
	const tem = lista.includes(cnpj);
	if (temOpenFinance && !tem) gravar([...lista, cnpj]);
	if (!temOpenFinance && tem) gravar(lista.filter((c) => c !== cnpj));
}

module.exports = { listar, marcarEmpresaAtual };
