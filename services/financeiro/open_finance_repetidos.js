/**
 * Cadastros repetidos no Open Finance (TecnoSpeed): até 14/12/2026 cada clique em "Open Finance" (Contas movimento)
 * criava outro cadastro da mesma conta bancária no pagador (Belka: a mesma conta 5 vezes). A conta movimento usa um
 * só (OPENFINANCE_HASH); os outros ficam com o extrato ligado na TecnoSpeed e contam como contas em uso.
 *
 * analisar() lista, por conta movimento com o Open Finance ligado, os outros cadastros da mesma conta bancária no
 * pagador (CNPJ da filial da conta). limpar() desliga o extrato deles (PUT /account/{hash} { statementActived: false };
 * a TecnoSpeed não exclui cadastro). Nunca mexe em:
 *   - um hash gravado em qualquer conta movimento deste banco;
 *   - um cadastro com a conexão do banco ativa (pode ser de outro sistema, como a API do Xkey Chamados).
 *
 * Chamada manual do acesso restrito (exceção à regra de só a rotina automática chamar a TecnoSpeed, como o vínculo):
 * um GET /account por pagador e um GET /account/{hash} por cadastro repetido (no máximo MAX_CONSULTAS por vez).
 */
const contasMovimento = require('../../models/financeiro/contas_movimento');
const Filial = require('../../models/parametro/empresa');
const bancoEmpresa = require('../../utils/banco_empresa');
const agenciaBancaria = require('../../utils/agencia_bancaria');
const { limpar: limparDocumento } = require('../../utils/documentos');
const openFinance = require('./open_finance_service');
const vinculo = require('./open_finance_vinculo');

const MAX_CONSULTAS = 60;

const mascarar = (hash) => (hash ? `${String(hash).slice(0, 6)}…` : '');

function listaContas(dados) {
	if (Array.isArray(dados)) return dados;
	if (dados && Array.isArray(dados.accounts)) return dados.accounts;
	if (dados && Array.isArray(dados.data)) return dados.data;
	return [];
}
const umaConta = (dados) => {
	const acc = dados && dados.accounts !== undefined ? dados.accounts : dados;
	return Array.isArray(acc) ? acc[0] || null : acc || null;
};

async function requisitar(metodo, url, headers, corpo) {
	const r = await fetch(url, { method: metodo, headers: { ...headers, 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined });
	const texto = await r.text().catch(() => '');
	let json = null;
	try { json = JSON.parse(texto); } catch (e) { /* sem JSON */ }
	if (!r.ok) {
		const diag = openFinance.interpretarErroProvedor(r, texto, json);
		const erro = new Error(`TecnoSpeed HTTP ${r.status}${diag.motivo ? `: ${diag.motivo}` : ''}`);
		erro.status = r.status;
		throw erro;
	}
	return json;
}

/** Contas movimento com o Open Finance ligado, com os dados bancários e o CNPJ do pagador (filial da conta). */
async function contasLigadas() {
	const todas = await contasMovimento.findAll({ attributes: ['codigo', 'nome', 'filial', 'banco', 'agencia', 'conta', 'open_finance', 'openfinance_hash'], raw: true });
	const emUso = new Set(todas.map((c) => String(c.openfinance_hash || '').trim()).filter(Boolean));
	const ligadas = todas.filter((c) => (c.open_finance === true || Number(c.open_finance) === 1) && String(c.openfinance_hash || '').trim());
	const filiais = ligadas.length
		? await Filial.findAll({ where: { codigo: [...new Set(ligadas.map((c) => c.filial))] }, attributes: ['codigo', 'cnpj'], raw: true })
		: [];
	const cnpjDa = new Map(filiais.map((f) => [Number(f.codigo), limparDocumento(f.cnpj)]));
	const contas = ligadas.map((c) => {
		const ag = agenciaBancaria.agencia(c.agencia, c.banco);
		const cc = agenciaBancaria.conta(c.conta);
		return {
			codigo: Number(c.codigo), nome: String(c.nome || '').trim(), hash: String(c.openfinance_hash).trim(),
			pagador: cnpjDa.get(Number(c.filial)) || '',
			dados: { bankCode: agenciaBancaria.codigoBanco(c.banco), agency: ag.numero, accountNumber: cc.numero },
			descricao: `Banco ${agenciaBancaria.codigoBanco(c.banco)} · Ag. ${c.agencia || ''} · C/C ${c.conta || ''}`,
		};
	});
	return { contas, emUso };
}

/**
 * Situação por conta movimento: { contas: [{ codigo, nome, descricao, em_uso, repetidos: [{ hash, mascara, extrato_ativo,
 * conexao_ativa, desligar, motivo }] }], total_desligar, falhas: [{ pagador, erro }], incompleto }.
 */
async function analisar() {
	if (String(bancoEmpresa.config('OPEN_FINANCE_SIMULADO') || '').toUpperCase() === 'S') {
		return { contas: [], total_desligar: 0, falhas: [], incompleto: false, simulado: true };
	}
	const { contas, emUso } = await contasLigadas();
	const urlBase = openFinance.urlBase();
	const resultado = { contas: [], total_desligar: 0, falhas: [], incompleto: false };
	let consultas = 0;

	const porPagador = new Map();
	for (const c of contas) {
		if (!c.pagador) continue;
		if (!porPagador.has(c.pagador)) porPagador.set(c.pagador, []);
		porPagador.get(c.pagador).push(c);
	}

	for (const [pagador, lista] of porPagador) {
		const headers = openFinance.cabecalhos(pagador);
		let cadastros;
		try {
			cadastros = listaContas(await requisitar('GET', `${urlBase}/account`, headers));
		} catch (erro) {
			resultado.falhas.push({ pagador, erro: erro.message });
			continue;
		}
		for (const conta of lista) {
			const repetidos = [];
			for (const acc of cadastros.filter((a) => a && a.accountHash && a.accountHash !== conta.hash && vinculo.mesmaConta(a, conta.dados))) {
				const item = { hash: acc.accountHash, mascara: mascarar(acc.accountHash), extrato_ativo: null, conexao_ativa: false, desligar: false, motivo: '' };
				if (emUso.has(acc.accountHash)) {
					item.motivo = 'Usado por outra conta movimento.';
				} else if (consultas >= MAX_CONSULTAS) {
					item.motivo = 'Não conferido nesta vez (muitos cadastros): rode de novo depois.';
					resultado.incompleto = true;
				} else {
					consultas++;
					try {
						const det = umaConta(await requisitar('GET', `${urlBase}/account/${encodeURIComponent(acc.accountHash)}`, headers)) || acc;
						item.conexao_ativa = vinculo.ativo(det);
						item.extrato_ativo = det.statementActived === undefined ? null : Boolean(det.statementActived);
						if (item.conexao_ativa) item.motivo = 'Conexão com o banco ativa neste cadastro (pode ser de outro sistema): não é desligado.';
						else if (item.extrato_ativo === false) item.motivo = 'Já desligado.';
						else item.desligar = true;
					} catch (erro) {
						item.motivo = `Não foi possível consultar: ${erro.message}`;
					}
				}
				if (item.desligar) resultado.total_desligar++;
				repetidos.push(item);
			}
			if (repetidos.length) {
				resultado.contas.push({ codigo: conta.codigo, nome: conta.nome, descricao: conta.descricao, em_uso: mascarar(conta.hash), repetidos });
			}
		}
	}
	return resultado;
}

/** Desliga o extrato dos cadastros repetidos que analisar() marcou. Devolve a análise com o resultado de cada um. */
async function limpar() {
	const analise = await analisar();
	if (analise.simulado) return { ...analise, desligados: 0 };
	const { contas } = await contasLigadas();
	const pagadorDa = new Map(contas.map((c) => [c.codigo, c.pagador]));
	const urlBase = openFinance.urlBase();
	let desligados = 0;
	for (const conta of analise.contas) {
		const pagador = pagadorDa.get(conta.codigo);
		const headers = openFinance.cabecalhos(pagador);
		for (const item of conta.repetidos.filter((r) => r.desligar)) {
			try {
				await requisitar('PUT', `${urlBase}/account/${encodeURIComponent(item.hash)}`, headers, { statementActived: false });
				item.desligado = true;
				desligados++;
			} catch (erro) {
				item.desligado = false;
				item.motivo = `Não foi possível desligar: ${erro.message}`;
			}
		}
	}
	return { ...analise, desligados };
}

/** Sem os hashes inteiros (só o começo) para a resposta da API. */
function semHashes(resultado) {
	return {
		...resultado,
		contas: resultado.contas.map((c) => ({ ...c, repetidos: c.repetidos.map(({ hash, ...r }) => r) })),
	};
}

module.exports = { analisar, limpar, semHashes, MAX_CONSULTAS };
