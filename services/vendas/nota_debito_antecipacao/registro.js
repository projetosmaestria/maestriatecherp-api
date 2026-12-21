const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const parametros = require('./parametros');

/*
 * Pendências de nota de débito criadas pelos recebimentos antecipados (chamado 52508). Tudo na transação de quem chama
 * (baixa de recebimentos, link de pagamento, crédito manual): a pendência nasce junto com o crédito do cliente e some
 * com ele no rollback. Sem a tabela (script_nota_debito_antecipado.sql não aplicado), nada muda nas rotinas.
 *
 *   exige(t, { filial, data })              a antecipação desta empresa e data precisa da nota de débito?
 *   conferirPedido(t, { orcamento, cliente, filial })   422 se o pedido não aceita a antecipação; devolve o pedido
 *   registrar(t, dados)                     grava a pendência (PENDENTE, prazo calculado) e devolve o ID
 *   aoEstornarTitulos / aoExcluirCreditos   nota emitida bloqueia (409); pendente ou dispensada vira CANCELADA
 */

const TABELA = () => `${b.PRI()}.nota_debito_antecipacao`;

/** Auditoria só depois do commit (no rollback, nada é registrado). */
function aposConfirmar(t, rotina) {
	const executar = () => Promise.resolve().then(rotina).catch((e) => console.error('Nota de débito: auditoria', e.message || e));
	if (t && typeof t.afterCommit === 'function') t.afterCommit(executar);
	else executar();
}

/** Linha de auditoria (Parâmetros > Log de usuário), tabela nota_debito_antecipacao. */
const ROTULOS = {
	situacao: 'Situação', motivo: 'Motivo', nota_debito: 'Nota de débito', nota_venda: 'Nota de venda', valor: 'Valor recebido', valor_dispensado: 'Faturado em até 5 dias',
	pedido: 'Pedido', cliente: 'Cliente', data_recebimento: 'Recebimento', prazo_emissao: 'Prazo para emitir', filial: 'Empresa',
};
function auditar(req, t, { id, acao, antes = null, depois = null, descricao = '' }) {
	if (!req) return;
	aposConfirmar(t, () => require('../../../utils/auditoria').registrar(req, {
		tabela: 'nota_debito_antecipacao', entidade: 'Nota de débito de antecipação', registroId: id, acao, antes, depois, rotulos: ROTULOS, descricao,
	}));
}

/** Registro no formato da auditoria. */
const paraAuditoria = (r) => (r ? {
	situacao: regras.SITUACOES[r.SITUACAO] || r.SITUACAO, motivo: r.MOTIVO || '', nota_debito: Number(r.NOTA_DEBITO_ID) || '', nota_venda: Number(r.NOTA_VENDA_ID) || '',
	valor: b.r2(r.VALOR), valor_dispensado: b.r2(r.VALOR_DISPENSADO), pedido: Number(r.ORCAMENTO_ID) || '', cliente: Number(r.CLIENTE) || '', data_recebimento: regras.dataIso(r.DATA_RECEBIMENTO),
	prazo_emissao: regras.dataIso(r.PRAZO_EMISSAO), filial: Number(r.FILIAL) || '',
} : null);

/** A antecipação recebida nesta empresa e data exige a nota de débito? (falso sem a estrutura do banco) */
async function exige(t, { filial, data }) {
	if (!(await parametros.instalado(t))) return false;
	const p = await parametros.ler(filial, t);
	return regras.exigeNota(data, p.inicio);
}

/** Lê e confere o pedido da antecipação (422 com a mensagem quando não aceita). Devolve a linha do cad_orca. */
async function conferirPedido(t, { orcamento, cliente, filial }) {
	const codigo = Number(orcamento) || 0;
	if (!codigo) {
		throw new b.ErroBaixa(422, 'A partir da Reforma Tributária, todo recebimento antecipado precisa estar ligado a um pedido de venda (a nota de débito '
			+ 'é emitida com os itens do pedido): informe o pedido.');
	}
	const [pedido] = await b.consultar(`SELECT CODIGO, FILIAL, CLIENTE, TIPO, SITUACAO FROM ${b.PRI()}.cad_orca WHERE CODIGO = :codigo`, { codigo }, t);
	const erros = regras.conferirPedido(pedido || null, { cliente, filial, codigo });
	// Sem detalhes: a baixa espalha os detalhes na resposta e o crédito manual usa a mensagem
	if (erros.length) throw new b.ErroBaixa(422, erros.join(' '));
	return pedido;
}

/**
 * Antecipação acima do pedido é bloqueada (422): o valor somado ao já antecipado (pendências não canceladas) não pode
 * passar do total dos produtos aprovados. O link de pagamento confere ao gerar o link, não ao receber (o dinheiro já
 * entrou): por isso registrar() aceita limitar: false.
 */
async function conferirLimite(t, { orcamento, valor, ignorar = 0 }) {
	const codigo = Number(orcamento) || 0;
	if (!codigo || !(await parametros.instalado(t))) return;
	const linhas = await b.consultar(`SELECT PRODUTO, QUANTIDADE, QTDE_MOV, UNITARIO, DESCONTO, APROVADO FROM ${b.PRI()}.pro_orca WHERE ORCAMENTO = :codigo`, { codigo }, t);
	const [ja] = await b.consultar(`SELECT IFNULL(SUM(VALOR), 0) AS VALOR FROM ${TABELA()} WHERE ORCAMENTO_ID = :codigo AND SITUACAO <> 'CANCELADA'
		AND ID <> :ignorar`, { codigo, ignorar: Number(ignorar) || 0 }, t);
	const problema = regras.conferirLimite({ pedido: codigo, valor, total: regras.totalAntecipavel(linhas), antecipado: ja ? Number(ja.VALOR) || 0 : 0 });
	if (problema) throw new b.ErroBaixa(422, problema);
}

/**
 * Grava a pendência. dados: { filial, cliente, orcamento, credClieId, ctReceb, data, valor, usuario, req }.
 * Devolve o ID (0 sem a tabela ou sem valor).
 */
async function registrar(t, { filial, cliente, orcamento, credClieId, ctReceb = null, data, valor, usuario = null, req = null, limitar = true }) {
	if (!(await parametros.instalado(t))) return 0;
	const v = b.r2(valor);
	const dataReceb = regras.dataIso(data) || b.agora().data;
	if (!(v > 0) || !(Number(credClieId) > 0)) return 0;
	if (limitar) await conferirLimite(t, { orcamento, valor: v });
	const agora = `${b.agora().data} ${b.agora().hora}`;
	const id = await b.inserir(`INSERT INTO ${TABELA()} (FILIAL, CLIENTE, ORCAMENTO_ID, CRED_CLIE_ID, CT_RECEB_ID, DATA_RECEBIMENTO, VALOR, PRAZO_EMISSAO,
		SITUACAO, USUARIO_ID, CRIADO_EM, ATUALIZADO_EM)
		VALUES (:filial, :cliente, :orcamento, :cred, :receb, :data, :valor, :prazo, 'PENDENTE', :usuario, :agora, :agora)`, {
		filial: Number(filial) || 0, cliente: Number(cliente) || 0, orcamento: Number(orcamento) || 0, cred: Number(credClieId), receb: Number(ctReceb) || null,
		data: dataReceb, valor: v, prazo: regras.prazo(dataReceb), usuario: Number(usuario) || null, agora,
	}, t);
	const [gravado] = await b.consultar(`SELECT * FROM ${TABELA()} WHERE ID = :id`, { id }, t);
	auditar(req, t, { id, acao: 'I', depois: paraAuditoria(gravado), descricao: `Pendência de nota de débito do pedido ${orcamento} (R$ ${b.moeda(v)})` });
	return id;
}

/**
 * Antecipação completa numa rotina: confere se a data exige a nota, o pedido (com `exigirPedido`, 422 sem ele) e grava
 * a pendência. Devolve { id, prazo } ou null quando não exige.
 */
async function antecipacao(t, { filial, cliente, orcamento, credClieId, ctReceb = null, data, valor, usuario = null, req = null, exigirPedido = true }) {
	if (!(await exige(t, { filial, data }))) return null;
	if (!(Number(orcamento) > 0) && !exigirPedido) return null;
	await conferirPedido(t, { orcamento, cliente, filial });
	// O pedido já vai no crédito (cred_clie.ORCAMENTO_ID) por credito.lancar, o único que grava o crédito
	const id = await registrar(t, { filial, cliente, orcamento, credClieId, ctReceb, data, valor, usuario, req });
	return id ? { id, prazo: regras.prazo(data) } : null;
}

/** Cancela (ou bloqueia, com nota emitida) as pendências encontradas pela condição. */
async function cancelarOuBloquear(t, { onde, params, motivo, simular = false, req = null, oQue }) {
	if (!(await parametros.instalado(t))) return { erros: [], canceladas: [] };
	const lista = await b.consultar(`SELECT * FROM ${TABELA()} WHERE ${onde} AND SITUACAO <> 'CANCELADA' ${simular ? '' : 'FOR UPDATE'}`, params, t);
	const emitidas = lista.filter((r) => r.SITUACAO === 'EMITIDA');
	if (emitidas.length) {
		return {
			erros: [`${oQue} tem nota de débito emitida (${emitidas.map((r) => `nota ${r.NOTA_DEBITO_ID}, pedido ${r.ORCAMENTO_ID}, R$ ${b.moeda(r.VALOR)}`).join('; ')}): `
				+ 'estorne ou cancele a nota de débito antes.'],
			canceladas: [],
		};
	}
	if (simular || !lista.length) return { erros: [], canceladas: lista.map((r) => Number(r.ID)) };
	const agora = `${b.agora().data} ${b.agora().hora}`;
	for (const r of lista) {
		await b.executar(`UPDATE ${TABELA()} SET SITUACAO = 'CANCELADA', MOTIVO = :motivo, ATUALIZADO_EM = :agora WHERE ID = :id`, { motivo, agora, id: r.ID }, t);
		auditar(req, t, { id: r.ID, acao: 'A', antes: paraAuditoria(r), depois: paraAuditoria({ ...r, SITUACAO: 'CANCELADA', MOTIVO: motivo }), descricao: motivo });
	}
	return { erros: [], canceladas: lista.map((r) => Number(r.ID)) };
}

/** Estorno da baixa de títulos antecipados. */
function aoEstornarTitulos(t, titulos, opcoes = {}) {
	const lista = (titulos || []).map(Number).filter((n) => n > 0);
	if (!lista.length) return Promise.resolve({ erros: [], canceladas: [] });
	return cancelarOuBloquear(t, { onde: 'CT_RECEB_ID IN (:lista)', params: { lista }, motivo: regras.MOTIVO_ESTORNO, oQue: 'O recebimento antecipado', ...opcoes });
}

/** Exclusão de lançamentos de crédito (crédito manual de antecipação). */
function aoExcluirCreditos(t, creditos, opcoes = {}) {
	const lista = (creditos || []).map(Number).filter((n) => n > 0);
	if (!lista.length) return Promise.resolve({ erros: [], canceladas: [] });
	return cancelarOuBloquear(t, { onde: 'CRED_CLIE_ID IN (:lista)', params: { lista }, motivo: 'Crédito da antecipação excluído', oQue: 'O crédito', ...opcoes });
}

module.exports = { TABELA, ROTULOS, aposConfirmar, auditar, paraAuditoria, exige, conferirPedido, conferirLimite, registrar, antecipacao, aoEstornarTitulos, aoExcluirCreditos };
