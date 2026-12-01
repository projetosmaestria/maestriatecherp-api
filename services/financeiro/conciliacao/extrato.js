const b = require('../baixa/banco');
const ofx = require('./ofx');
const sugestao = require('./sugestao');
const saldos = require('./saldos');

/*
 * Linhas do extrato bancário (cad_extratobanco_tabela / cad_extratobanco_linhas, banco público, tabelas do desktop):
 * gravação das transações do OFX e do Open Finance e identificação da conta do arquivo.
 *   - a conta é identificada como o desktop (ct_mvto.ACCTID; aqui também pelo número da conta) e, se não for
 *     identificada, a importação é recusada pedindo a conta (o SAX Web antigo caía na primeira conta bancária);
 *   - cada transação é única por conta + identificador do banco (CHAVE_BANCO, índice único do script
 *     script_conciliacao_bancaria.sql): reimportar o mesmo período não duplica;
 *   - o valor é gravado com sinal (saída negativa), como o desktop; a leitura usa ABS(VALOR) + TIPO;
 *   - depois de gravar, as sugestões da conta no período são recalculadas no servidor;
 *   - transação pendente no banco (Open Finance PENDING, `pendente: true`) grava SITUACAO_BANCO = 'P' (fora do saldo e da
 *     sugestão); quando volta lançada com o mesmo id, a linha passa a lançada (`promovidas`);
 *   - o saldo do OFX (contábil e disponível) vai para cad_extratobanco_saldo mesmo quando o arquivo não traz linha nova.
 */

class ErroExtrato extends Error {
	constructor(status, mensagem, extra = {}) { super(mensagem); this.status = status; Object.assign(this, extra); }
}

/** Contas cujo número (ACCTID ou CONTA) e banco batem com o arquivo. */
async function contasDoArquivo(t, lido) {
	const numero = ofx.digitosConta(lido.conta);
	if (!numero) return [];
	const banco = ofx.codigoBanco(lido.banco);
	const todas = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, BANCO AS banco, CONTA AS conta, ACCTID AS acctid, FILIAL AS filial
		FROM ${b.FIN()}.ct_mvto WHERE TIPO_CONTA <> 'C'`, {}, t);
	const bateBanco = (c) => !banco || !ofx.codigoBanco(String(c.banco).split('-')[0]) || ofx.codigoBanco(String(c.banco).split('-')[0]) === banco;
	const porAcctid = todas.filter((c) => ofx.digitosConta(c.acctid) === numero && bateBanco(c));
	if (porAcctid.length) return porAcctid;
	// Sem ACCTID cadastrado: número da conta com ou sem o dígito
	return todas.filter((c) => bateBanco(c) && ofx.digitosConta(c.conta) && (ofx.digitosConta(c.conta) === numero || ofx.digitosConta(c.conta).slice(0, -1) === numero || ofx.digitosConta(c.conta) === numero.slice(0, -1)));
}

/** Identificadores do banco já gravados na conta (inclusive linhas do desktop, sem CHAVE_BANCO). */
async function chavesExistentes(t, conta, inicio, fim) {
	const linhas = await b.consultar(`SELECT l.CHAVE_BANCO AS chave, TRIM(l.ID_REGISTRO) AS fitid FROM ${b.PUB()}.cad_extratobanco_linhas l
		LEFT JOIN ${b.PUB()}.cad_extratobanco_tabela tb ON tb.CODIGO = l.CAD_EXTRATOBANCO_ID
		WHERE (l.CT_MOVTO_ID = :conta OR (l.CT_MOVTO_ID IS NULL AND tb.CT_MOVTO_ID = :conta)) AND l.DATA BETWEEN :inicio AND :fim`, { conta, inicio, fim }, t);
	const s = new Set();
	linhas.forEach((l) => { if (l.chave) s.add(String(l.chave)); if (l.fitid) s.add(String(l.fitid)); });
	return s;
}

/**
 * Grava as transações na conta: cabeçalho (cad_extratobanco_tabela) + linhas novas. Devolve
 * { extrato, novas, repetidas }. O cabeçalho só fica quando há linha nova.
 */
async function gravar(t, { conta, origem, arquivo, transacoes, inicio, fim, saldo = null, usuario = 0, dadosBanco = {} }) {
	const existentes = await chavesExistentes(t, conta.codigo, inicio, fim);
	const novas = transacoes.filter((x) => !existentes.has(x.chave) && !(x.fitid && existentes.has(x.fitid)));
	// Pendentes que o banco já lançou (mesmo id): passam a lançadas
	const lancadas = transacoes.filter((x) => !x.pendente && existentes.has(x.chave)).map((x) => String(x.chave).slice(0, 120));
	const promovidas = lancadas.length ? await b.executar(`UPDATE ${b.PUB()}.cad_extratobanco_linhas SET SITUACAO_BANCO = NULL
		WHERE CT_MOVTO_ID = :conta AND SITUACAO_BANCO = 'P' AND CHAVE_BANCO IN (:chaves)`, { conta: conta.codigo, chaves: lancadas }, t) : 0;
	if (!novas.length) return { extrato: 0, novas: 0, repetidas: transacoes.length, promovidas };
	const totalC = novas.filter((x) => x.tipo === 'C').reduce((s, x) => s + x.valor, 0);
	const totalD = novas.filter((x) => x.tipo === 'D').reduce((s, x) => s + x.valor, 0);
	const extrato = await b.inserir(`INSERT INTO ${b.PUB()}.cad_extratobanco_tabela
		(ARQUIVO, BANCO, AGENCIA, CONTA, DATA_IMPORTACAO, DATA_INICIO, DATA_FINAL, CONCILIADO, VALOR_TOTAL_C_ARQUIVO, VALOR_TOTAL_D_ARQUIVO, CT_MOVTO_ID,
		 ORIGEM, SALDO_BANCO, DATA_SALDO, USUARIO_ID)
		VALUES (:arquivo, :banco, :agencia, :numero, :hoje, :inicio, :fim, 'N', :totalC, :totalD, :conta, :origem, :saldo, :dataSaldo, :usuario)`, {
		arquivo: String(arquivo || '').slice(0, 255), banco: String(dadosBanco.banco || conta.banco || '').slice(0, 5), agencia: String(dadosBanco.agencia || conta.agencia || '').slice(0, 10),
		numero: String(dadosBanco.conta || conta.conta || '').slice(0, 20), hoje: b.agora().data, inicio, fim, totalC: b.r2(totalC), totalD: b.r2(totalD), conta: conta.codigo,
		origem, saldo: saldo ? saldo.valor : null, dataSaldo: saldo ? saldo.data : null, usuario: Number(usuario) || null,
	}, t);
	const regras = await sugestao.lerRegras(t);
	const bancoConta = ofx.codigoBanco(String(conta.banco || '').split('-')[0]);
	const tipoTexto = (descricao) => {
		const d = String(descricao || '').toUpperCase();
		const r = regras.filter((x) => x.descricao && d.includes(String(x.descricao).toUpperCase().trim()))
			.filter((x) => !(Number(x.conta) > 0) || Number(x.conta) === Number(conta.codigo))
			.filter((x) => { const bc = ofx.codigoBanco(x.banco); return !bc || bc === '000' || bc === bancoConta; })
			.sort((p, q) => String(q.descricao).length - String(p.descricao).length)[0];
		return r ? Number(r.tipo_id) || null : null;
	};
	let gravadas = 0;
	for (const x of novas) {
		gravadas += await b.executar(`INSERT IGNORE INTO ${b.PUB()}.cad_extratobanco_linhas
			(CAD_EXTRATOBANCO_ID, ID_REGISTRO, TIPO, DATA, VALOR, DESCRICAO, NUMERO_DOCUMENTO, CONCILIADO, MV_CONTA_ID, TIPO_TEXTO_ID, PAGAR_ID, CNPJ_CPF,
			 CT_MOVTO_ID, CHAVE_BANCO, ORIGEM_EXTRATO, SITUACAO_BANCO)
			VALUES (:extrato, :fitid, :tipo, :data, :valor, :descricao, :documento, 'N', NULL, :tipoTexto, 0, :cnpj, :conta, :chave, :origem, :situacao)`, {
			extrato, fitid: String(x.fitid || x.chave).slice(0, 100), tipo: x.tipo, data: x.data, valor: x.tipo === 'D' ? -b.r2(x.valor) : b.r2(x.valor),
			descricao: String(x.descricao || '').slice(0, 255), documento: String(x.documento || '').slice(0, 15), tipoTexto: tipoTexto(x.descricao),
			cnpj: x.cnpjCpf ? String(x.cnpjCpf).slice(0, 18) : null, conta: conta.codigo, chave: String(x.chave).slice(0, 120), origem, situacao: x.pendente ? 'P' : null,
		}, t);
	}
	return { extrato, novas: gravadas, repetidas: transacoes.length - gravadas, promovidas };
}

/**
 * Importa o OFX. contaEscolhida: conta informada pelo usuário (obrigatória quando o arquivo não identifica a conta).
 * contasPermitidas: contas que o usuário pode conciliar. filiais: empresas para as sugestões de títulos.
 */
async function importarOfx({ conteudo, arquivo, contaEscolhida, contasPermitidas, filiais, usuario, transaction = null }) {
	let lido;
	try { lido = ofx.ler(conteudo); } catch (e) { throw new ErroExtrato(422, e.message); }
	return b.emTransacao(transaction, async (t) => {
		const doArquivo = await contasDoArquivo(t, lido);
		const permitida = (codigo) => contasPermitidas.find((c) => Number(c.codigo) === Number(codigo));
		let conta = null;
		if (contaEscolhida) {
			conta = permitida(contaEscolhida);
			if (!conta) throw new ErroExtrato(403, 'Esta conta não está liberada para você (Colaboradores > contas do colaborador e liberação de filial).');
			if (doArquivo.length && !doArquivo.some((c) => Number(c.codigo) === Number(conta.codigo))) {
				throw new ErroExtrato(422, `O arquivo é da conta ${doArquivo.map((c) => `${c.codigo} - ${c.nome}`).join(' / ')} (banco ${lido.banco || '?'}, conta ${lido.conta || '?'}), não da conta escolhida (${conta.nome}). Confira o arquivo ou escolha a conta certa.`, { contas_arquivo: doArquivo.map((c) => c.codigo) });
			}
		} else if (doArquivo.length === 1) {
			conta = permitida(doArquivo[0].codigo);
			if (!conta) throw new ErroExtrato(403, `O arquivo é da conta ${doArquivo[0].nome}, que não está liberada para você.`);
		} else {
			const motivo = doArquivo.length > 1
				? `O arquivo (banco ${lido.banco || '?'}, conta ${lido.conta || '?'}) corresponde a mais de uma conta movimento: ${doArquivo.map((c) => c.nome).join(', ')}.`
				: `A conta do arquivo (banco ${lido.banco || '?'}, agência ${lido.agencia || '?'}, conta ${lido.conta || '?'}) não foi encontrada nas contas movimento.`;
			throw new ErroExtrato(422, `${motivo} Escolha a conta do extrato e importe de novo (para identificar sozinho da próxima vez, preencha o número da conta do arquivo OFX no cadastro da conta movimento).`, { precisa_conta: true, banco: lido.banco, conta_arquivo: lido.conta });
		}
		const gravado = await gravar(t, { conta, origem: 'O', arquivo, transacoes: lido.transacoes, inicio: lido.inicio, fim: lido.fim, saldo: lido.saldo, usuario, dadosBanco: lido });
		const sug = gravado.novas ? await sugestao.recalcular(t, { conta: conta.codigo, inicio: lido.inicio, fim: lido.fim, filiais }) : { linhas: 0, sugeridas: 0 };
		// Saldo do banco no histórico (aba Saldos), mesmo sem linha nova
		const saldosGuardados = (await saldos.registrarOfx(t, { conta: conta.codigo, saldo: lido.saldo, tipo: 'C', extrato: gravado.extrato, usuario }) ? 1 : 0)
			+ (await saldos.registrarOfx(t, { conta: conta.codigo, saldo: lido.disponivel, tipo: 'D', extrato: gravado.extrato, usuario }) ? 1 : 0);
		return { conta: { codigo: conta.codigo, nome: conta.nome }, inicio: lido.inicio, fim: lido.fim, transacoes: lido.transacoes.length, ...gravado, sugeridas: sug.sugeridas || 0, saldo: lido.saldo, disponivel: lido.disponivel, saldos_guardados: saldosGuardados };
	});
}

module.exports = { ErroExtrato, contasDoArquivo, gravar, importarOfx, chavesExistentes };
