const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const db_financeiro = require('../../databases/sq_financeiro');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const { b, semTabela } = require('../../services/financeiro/cobranca_bancaria/comum');
const bancos = require('../../services/financeiro/cobranca_bancaria/bancos');
const filtros = require('./cobranca_remessas_filtros');

/*
 * Financeiro > Recebimentos > Remessas de cobrança (rota /cobranca_remessas): consultas da tela das remessas CNAB da
 * cobrança registrada pelo SAX Web — listagem das remessas (grid com colunas, filtro avançado, contagem e exportação),
 * a remessa com os títulos, os retornos importados e os tipos de recebimento com remessa (fila e próximo número).
 * Gerar, baixar, descartar e importar retorno ficam em /cobranca_bancaria (motor em services/financeiro/cobranca_bancaria).
 * Permissões: 113.01 (remessas) e 145.01 (retornos). Empresas: pela empresa do tipo de recebimento (ou da conta).
 * Bases sem o script_cobranca_cnab.sql respondem lista vazia com `sem_script`.
 */

const PERM = {
	acessar: ['113.01', 'Acessar (113.01)', 'consultar as remessas de cobrança'],
	retorno: ['145.01', 'Acessar (145.01)', 'consultar os retornos de cobrança'],
};
const CAMINHOS = {
	113: 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Recebimentos &gt; Cobrança &gt; 113 - Bloquetos e arquivos de remessa para cobrança',
	145: 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Recebimentos &gt; Cobrança &gt; 145 - Processamento de arquivos de retorno',
};

async function exigir(req, res, [codigo, funcao, acao]) {
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHOS[codigo.split('.')[0]]} &gt; Marcar ${funcao}</small>`,
		permissao: codigo,
	});
	return false;
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	console.error(`[Remessas de cobrança] ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto} agora.` });
}

const FIN = () => b.FIN();
const PUB = () => b.PUB();
const idDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const txt = (v) => String(v ?? '').trim();
const dig = (v) => String(v ?? '').replace(/\D/g, '');
const dataValida = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
const lista = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((x) => Number(x)).filter((x) => x > 0);
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
// Empresa do convênio: a do tipo de recebimento ou, sem ela, a da conta movimento (como services/.../convenio.js)
const FILIAL = 'COALESCE(NULLIF(t.FILIAL, 0), NULLIF(m.FILIAL, 0), 1)';

const SITUACOES_REMESSA = { GERADA: 'Gerada', BAIXADA: 'Arquivo baixado', DESCARTADA: 'Descartada' };
const MOVIMENTOS = { ENTRADA: 'Entrada (boleto novo)', BAIXA: 'Pedido de baixa', VENCIMENTO: 'Alteração de vencimento', VALOR: 'Alteração de valor' };
const SITUACOES_BOLETO = {
	PENDENTE: 'Na fila da remessa', ENVIADO: 'Enviado, aguardando o banco', REGISTRADO: 'Registrado no banco', REJEITADO: 'Rejeitado pelo banco',
	LIQUIDADO: 'Pago no banco', BAIXADO: 'Baixado no banco',
};
const nomeBanco = (codigo) => {
	try { return bancos.perfil(codigo).nome; } catch (e) { return codigo ? `Banco ${codigo}` : ''; }
};

/** As tabelas da etapa 2 existem nesta empresa? (guardado por 10 minutos) */
const cache = new Map();
async function temTabelas() {
	const banco = String(FIN());
	const g = cache.get(banco);
	if (g && Date.now() - g.em < 10 * 60 * 1000) return g.existe;
	let existe = false;
	try {
		const [l] = await b.consultar("SELECT COUNT(*) AS q FROM information_schema.TABLES WHERE TABLE_SCHEMA = :banco AND TABLE_NAME IN ('cobranca_remessa', 'cobranca_retorno')", { banco: banco.replace(/`/g, '') });
		existe = Number(l && l.q) === 2;
	} catch (e) { existe = false; }
	cache.set(banco, { existe, em: Date.now() });
	return existe;
}
const SEM_SCRIPT = 'A remessa CNAB da cobrança registrada ainda não foi instalada no banco de dados desta empresa (script_cobranca_cnab.sql). Fale com o suporte da MaestriaTech.';

const ITENS = (cond) => `(SELECT COUNT(*) FROM ${FIN()}.cobranca_remessa_item i WHERE i.REMESSA_ID = r.ID AND ${cond})`;
const BOLETOS = (cond) => `(SELECT COUNT(*) FROM ${FIN()}.cobranca_titulo x WHERE x.REMESSA_ID = r.ID AND ${cond})`;
const DATA_HORA = (c) => `DATE_FORMAT(${c}, '%Y-%m-%d %H:%i:%s')`;

const SQL_REMESSA = (extras = '') => `SELECT r.ID AS id, r.CONVENIO_ID AS convenio_id, r.NSA AS nsa, r.NOME_ARQUIVO AS nome_arquivo, r.SITUACAO AS situacao,
		r.QTD_TITULOS AS titulos, r.QTD_REGISTROS AS registros, r.VALOR_TOTAL AS valor, r.OBSERVACAO AS observacao,
		${DATA_HORA('r.GERADA_EM')} AS gerada_em, ${DATA_HORA('r.BAIXADA_EM')} AS baixada_em, ${DATA_HORA('r.DESCARTADA_EM')} AS descartada_em,
		TRIM(vg.APELIDO) AS gerada_por_nome, TRIM(vb.APELIDO) AS baixada_por_nome, TRIM(vd.APELIDO) AS descartada_por_nome,
		c.TIPO_RECEBIMENTO_ID AS tipo, TRIM(t.NOME) AS tipo_nome, c.BANCO AS banco, IFNULL(c.ARQUIVO_TESTE, 'N') AS teste, TRIM(m.NOME) AS conta_nome, ${FILIAL} AS filial,
		${ITENS("i.MOVIMENTO = 'ENTRADA'")} AS entradas, ${ITENS("i.MOVIMENTO IN ('VENCIMENTO','VALOR')")} AS alteracoes, ${ITENS("i.MOVIMENTO = 'BAIXA'")} AS baixas,
		${BOLETOS("x.SITUACAO = 'ENVIADO'")} AS aguardando, ${BOLETOS("x.SITUACAO IN ('REGISTRADO','LIQUIDADO','BAIXADO')")} AS confirmados,
		${BOLETOS("x.SITUACAO = 'REJEITADO'")} AS rejeitados
		${extras}
	FROM ${FIN()}.cobranca_remessa r
	JOIN ${FIN()}.cobranca_convenio c ON c.ID = r.CONVENIO_ID
	LEFT JOIN ${FIN()}.tip_rece t ON t.CODIGO = c.TIPO_RECEBIMENTO_ID
	LEFT JOIN ${FIN()}.ct_mvto m ON m.CODIGO = t.CONTA
	LEFT JOIN ${PUB()}.cad_vend vg ON vg.CODIGO = r.GERADA_POR
	LEFT JOIN ${PUB()}.cad_vend vb ON vb.CODIGO = r.BAIXADA_POR
	LEFT JOIN ${PUB()}.cad_vend vd ON vd.CODIGO = r.DESCARTADA_POR`;

const ORDENS = {
	id: 'r.ID', gerada_em: 'r.GERADA_EM', nsa: 'r.NSA', tipo_nome: 't.NOME', situacao: 'r.SITUACAO', titulos: 'r.QTD_TITULOS', valor: 'r.VALOR_TOTAL',
	baixada_em: 'r.BAIXADA_EM',
};

const remessaDe = (r) => ({
	...r, valor: r2(r.valor), situacao_nome: SITUACOES_REMESSA[r.situacao] || r.situacao, banco_nome: nomeBanco(r.banco),
	titulos: Number(r.titulos) || 0, registros: Number(r.registros) || 0, entradas: Number(r.entradas) || 0, alteracoes: Number(r.alteracoes) || 0,
	baixas: Number(r.baixas) || 0, aguardando: Number(r.aguardando) || 0, confirmados: Number(r.confirmados) || 0, rejeitados: Number(r.rejeitados) || 0,
});

function lerOrdem(q) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		if (pedida) return [pedida.campo, pedida.ordem];
	} catch (e) { /* ordem simples */ }
	return [q.ordem, q.direcao];
}

exports.filtros = (req, res) => filtros.catalogo(req, res);

/**
 * GET /cobranca_remessas — remessas (grid, contagem e exportação).
 * ?texto=&situacao=(GERADA|BAIXADA|DESCARTADA|todas; vazio = sem as descartadas)&tipo=&banco=&gerada_de=&gerada_ate=&ids=&avancado=&colunas=&ordem=&offset=&limit=&somente_total=1
 */
exports.listar = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.acessar)) return;
		if (!await temTabelas()) return res.json({ total: 0, data: [], sem_script: true, aviso: SEM_SCRIPT });
		const q = req.query;
		const where = ['1 = 1'];
		const repl = {};
		if (SITUACOES_REMESSA[q.situacao]) { where.push('r.SITUACAO = :sit'); repl.sit = q.situacao; } else if (q.situacao !== 'todas') where.push("r.SITUACAO <> 'DESCARTADA'");
		if (Number(q.tipo)) { where.push('c.TIPO_RECEBIMENTO_ID = :tipo'); repl.tipo = Number(q.tipo); }
		if (/^\d{3}$/.test(String(q.banco || ''))) { where.push('c.BANCO = :banco'); repl.banco = String(q.banco); }
		if (dataValida(q.gerada_de)) { where.push('r.GERADA_EM >= :gde'); repl.gde = dataValida(q.gerada_de); }
		if (dataValida(q.gerada_ate)) { where.push('r.GERADA_EM < DATE_ADD(:gate, INTERVAL 1 DAY)'); repl.gate = dataValida(q.gerada_ate); }
		if (q.ids) { const ids = lista(q.ids); if (ids.length) { where.push('r.ID IN (:ids)'); repl.ids = ids; } }
		if (txt(q.texto)) {
			where.push(`(r.NOME_ARQUIVO LIKE :txt OR r.NSA = :txtn OR r.ID = :txtn OR t.NOME LIKE :txt OR m.NOME LIKE :txt
				OR EXISTS (SELECT 1 FROM ${FIN()}.cobranca_remessa_item i LEFT JOIN ${FIN()}.ct_receb cr ON cr.CODIGO = i.CONTA_RECEBER_ID
					WHERE i.REMESSA_ID = r.ID AND (i.CONTA_RECEBER_ID = :txtn OR i.NOSSO_NUMERO_TEXTO LIKE :txt OR cr.DOCUMENTO LIKE :txt)))`);
			repl.txt = `%${txt(q.texto)}%`;
			repl.txtn = Number(dig(q.texto)) || -1;
		}
		if (q.avancado) {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido: () => true });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => db_financeiro.escape(v))})`);
		}
		const cond = `${where.join(' AND ')} ${await filiais.condicao(req, FILIAL)}`;
		const catalogo = filtros.colunas();
		const pedidas = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas) : colunasGrid.colunasPadrao(catalogo);
		const extras = pedidas.filter((c) => catalogo[c].sql).map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('');
		const [campo, dir] = lerOrdem(q);
		const ordem = ORDENS[campo] || (pedidas.includes(campo) && catalogo[campo] && catalogo[campo].sql ? `col_${campo}` : 'r.GERADA_EM');
		const direcao = String(dir).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		const BASE = `FROM ${FIN()}.cobranca_remessa r JOIN ${FIN()}.cobranca_convenio c ON c.ID = r.CONVENIO_ID
			LEFT JOIN ${FIN()}.tip_rece t ON t.CODIGO = c.TIPO_RECEBIMENTO_ID LEFT JOIN ${FIN()}.ct_mvto m ON m.CODIGO = t.CONTA`;
		const [tot] = await b.consultar(`SELECT COUNT(*) AS n ${BASE} WHERE ${cond}`, repl);
		const total = Number(tot && tot.n) || 0;
		if (q.somente_total === '1') return res.json({ total });
		const limit = q.limit === undefined ? 25 : Math.min(Math.max(Number(q.limit) || 100000, 1), 100000);
		const offset = Math.max(Number(q.offset) || 0, 0);
		const linhas = await b.consultar(`${SQL_REMESSA(extras)} WHERE ${cond} ORDER BY ${ordem} ${direcao}, r.ID DESC LIMIT ${offset}, ${limit}`, repl);
		res.json({ total, data: linhas.map(remessaDe) });
	} catch (erro) {
		if (semTabela(erro)) return res.json({ total: 0, data: [], sem_script: true, aviso: SEM_SCRIPT });
		responderErro(res, erro, 'listar as remessas de cobrança');
	}
};

/** Remessa (com o filtro de empresas do usuário) ou null. */
async function lerRemessa(req, id) {
	const [r] = await b.consultar(`${SQL_REMESSA()} WHERE r.ID = :id ${await filiais.condicao(req, FILIAL)}`, { id });
	return r ? remessaDe(r) : null;
}

/** GET /cobranca_remessas/:id — a remessa com os títulos (movimento, situação atual do boleto e cliente). */
exports.ler = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.acessar)) return;
		if (!await temTabelas()) return res.status(404).json({ message: SEM_SCRIPT });
		const rem = await lerRemessa(req, idDe(req.params.id));
		if (!rem) return res.status(404).json({ message: 'Remessa não encontrada.' });
		const itens = await b.consultar(`SELECT i.ID AS id, i.CONTA_RECEBER_ID AS titulo, i.MOVIMENTO AS movimento, i.NOSSO_NUMERO_TEXTO AS nosso_numero, i.VALOR AS valor,
				DATE_FORMAT(i.VENCIMENTO, '%Y-%m-%d') AS vencimento, TRIM(cr.DOCUMENTO) AS documento, TRIM(cl.NOME) AS cliente_nome,
				x.SITUACAO AS boleto_situacao, x.MENSAGEM AS boleto_mensagem, x.REMESSA_ID AS boleto_remessa
			FROM ${FIN()}.cobranca_remessa_item i
			LEFT JOIN ${FIN()}.ct_receb cr ON cr.CODIGO = i.CONTA_RECEBER_ID
			LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = cr.CLIENTE
			LEFT JOIN ${FIN()}.cobranca_titulo x ON x.ID = i.COBRANCA_TITULO_ID
			WHERE i.REMESSA_ID = :id ORDER BY i.ID`, { id: rem.id });
		res.json({
			...rem,
			itens: itens.map((i) => ({
				...i, valor: r2(i.valor), movimento_nome: MOVIMENTOS[i.movimento] || i.movimento,
				boleto_situacao_nome: SITUACOES_BOLETO[i.boleto_situacao] || i.boleto_situacao || '',
			})),
		});
	} catch (erro) {
		responderErro(res, erro, 'abrir a remessa');
	}
};

/**
 * GET /cobranca_remessas/tipos — tipos de recebimento com cobrança registrada por arquivo de remessa (filtro da tela e
 * "Gerar remessa"): convênio, banco, ativo, próximo número de remessa e comandos na fila por operação.
 */
exports.tipos = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.acessar)) return;
		if (!await temTabelas()) return res.json({ tipos: [], sem_script: true, aviso: SEM_SCRIPT });
		const linhas = await b.consultar(`SELECT t.CODIGO AS tipo, TRIM(t.NOME) AS tipo_nome, c.ID AS convenio, c.BANCO AS banco, c.CANAL AS canal,
				IF(c.ATIVO = 'S' AND IFNULL(t.COBRANCA_SAXWEB, 'N') = 'S', 'S', 'N') AS ativo, IFNULL(c.ARQUIVO_TESTE, 'N') AS teste,
				IFNULL(t.SEQ_REMESSA, 1) AS proxima_remessa, TRIM(m.NOME) AS conta_nome,
				(SELECT COUNT(*) FROM ${FIN()}.cobranca_fila f WHERE f.CONVENIO_ID = c.ID AND f.SITUACAO = 'PENDENTE' AND f.OPERACAO = 'REGISTRAR') AS entradas,
				(SELECT COUNT(*) FROM ${FIN()}.cobranca_fila f WHERE f.CONVENIO_ID = c.ID AND f.SITUACAO = 'PENDENTE' AND f.OPERACAO = 'ALTERAR') AS alteracoes,
				(SELECT COUNT(*) FROM ${FIN()}.cobranca_fila f WHERE f.CONVENIO_ID = c.ID AND f.SITUACAO = 'PENDENTE' AND f.OPERACAO = 'BAIXAR') AS baixas
			FROM ${FIN()}.cobranca_convenio c JOIN ${FIN()}.tip_rece t ON t.CODIGO = c.TIPO_RECEBIMENTO_ID LEFT JOIN ${FIN()}.ct_mvto m ON m.CODIGO = t.CONTA
			WHERE c.CANAL LIKE 'CNAB%' ${await filiais.condicao(req, FILIAL)} ORDER BY t.NOME`);
		res.json({
			tipos: linhas.map((l) => ({
				...l, banco_nome: nomeBanco(l.banco), proxima_remessa: Number(l.proxima_remessa) || 1,
				entradas: Number(l.entradas) || 0, alteracoes: Number(l.alteracoes) || 0, baixas: Number(l.baixas) || 0,
				na_fila: (Number(l.entradas) || 0) + (Number(l.alteracoes) || 0) + (Number(l.baixas) || 0),
			})),
		});
	} catch (erro) {
		if (semTabela(erro)) return res.json({ tipos: [], sem_script: true, aviso: SEM_SCRIPT });
		responderErro(res, erro, 'listar os tipos de recebimento com remessa');
	}
};

const ORDENS_RETORNO = { importado_em: 'rt.IMPORTADO_EM', nsa: 'rt.NSA', tipo_nome: 't.NOME', ocorrencias: 'rt.QTD_OCORRENCIAS', baixados: 'rt.QTD_BAIXADOS', valor_pago: 'rt.VALOR_PAGO' };

/**
 * GET /cobranca_remessas/retornos — retornos importados (grid e exportação).
 * ?texto=&tipo=&banco=&importado_de=&importado_ate=&com_rejeitados=S&ids=&ordem=&direcao=&offset=&limit=&somente_total=1
 */
exports.retornos = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.retorno)) return;
		if (!await temTabelas()) return res.json({ total: 0, data: [], sem_script: true, aviso: SEM_SCRIPT });
		const q = req.query;
		const where = ['1 = 1'];
		const repl = {};
		if (Number(q.tipo)) { where.push('c.TIPO_RECEBIMENTO_ID = :tipo'); repl.tipo = Number(q.tipo); }
		if (/^\d{3}$/.test(String(q.banco || ''))) { where.push('c.BANCO = :banco'); repl.banco = String(q.banco); }
		if (dataValida(q.importado_de)) { where.push('rt.IMPORTADO_EM >= :ide'); repl.ide = dataValida(q.importado_de); }
		if (dataValida(q.importado_ate)) { where.push('rt.IMPORTADO_EM < DATE_ADD(:iate, INTERVAL 1 DAY)'); repl.iate = dataValida(q.importado_ate); }
		if (q.com_rejeitados === 'S') where.push('rt.QTD_REJEITADOS > 0');
		if (q.ids) { const ids = lista(q.ids); if (ids.length) { where.push('rt.ID IN (:ids)'); repl.ids = ids; } }
		if (txt(q.texto)) {
			where.push(`(rt.NOME_ARQUIVO LIKE :txt OR rt.NSA = :txtn OR rt.ID = :txtn OR t.NOME LIKE :txt
				OR EXISTS (SELECT 1 FROM ${FIN()}.cobranca_evento e WHERE e.RETORNO_ID = rt.ID AND (e.CONTA_RECEBER_ID = :txtn OR e.NOSSO_NUMERO = :txtn)))`);
			repl.txt = `%${txt(q.texto)}%`;
			repl.txtn = Number(dig(q.texto)) || -1;
		}
		const cond = `${where.join(' AND ')} ${await filiais.condicao(req, FILIAL)}`;
		const BASE = `FROM ${FIN()}.cobranca_retorno rt JOIN ${FIN()}.cobranca_convenio c ON c.ID = rt.CONVENIO_ID
			LEFT JOIN ${FIN()}.tip_rece t ON t.CODIGO = c.TIPO_RECEBIMENTO_ID LEFT JOIN ${FIN()}.ct_mvto m ON m.CODIGO = t.CONTA`;
		const [tot] = await b.consultar(`SELECT COUNT(*) AS n ${BASE} WHERE ${cond}`, repl);
		const total = Number(tot && tot.n) || 0;
		if (q.somente_total === '1') return res.json({ total });
		const [campo, dir] = lerOrdem(q);
		const ordem = ORDENS_RETORNO[campo] || 'rt.IMPORTADO_EM';
		const direcao = String(dir).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		const limit = q.limit === undefined ? 25 : Math.min(Math.max(Number(q.limit) || 100000, 1), 100000);
		const offset = Math.max(Number(q.offset) || 0, 0);
		const linhas = await b.consultar(`SELECT rt.ID AS id, rt.NOME_ARQUIVO AS nome_arquivo, rt.NSA AS nsa, DATE_FORMAT(rt.DATA_GERACAO, '%Y-%m-%d') AS data_geracao,
				rt.QTD_OCORRENCIAS AS ocorrencias, rt.QTD_BAIXADOS AS baixados, rt.QTD_REJEITADOS AS rejeitados, rt.QTD_IGNORADOS AS ignorados,
				rt.VALOR_PAGO AS valor_pago, rt.RESUMO AS resumo, ${DATA_HORA('rt.IMPORTADO_EM')} AS importado_em, TRIM(vi.APELIDO) AS importado_por_nome,
				c.TIPO_RECEBIMENTO_ID AS tipo, TRIM(t.NOME) AS tipo_nome, c.BANCO AS banco, TRIM(m.NOME) AS conta_nome
			${BASE} LEFT JOIN ${PUB()}.cad_vend vi ON vi.CODIGO = rt.IMPORTADO_POR
			WHERE ${cond} ORDER BY ${ordem} ${direcao}, rt.ID DESC LIMIT ${offset}, ${limit}`, repl);
		res.json({
			total,
			data: linhas.map((l) => {
				let resumo = {};
				try { resumo = l.resumo ? JSON.parse(l.resumo) : {}; } catch (e) { resumo = {}; }
				return {
					...l, resumo, banco_nome: nomeBanco(l.banco), valor_pago: r2(l.valor_pago), ocorrencias: Number(l.ocorrencias) || 0,
					baixados: Number(l.baixados) || 0, rejeitados: Number(l.rejeitados) || 0, ignorados: Number(l.ignorados) || 0,
				};
			}),
		});
	} catch (erro) {
		if (semTabela(erro)) return res.json({ total: 0, data: [], sem_script: true, aviso: SEM_SCRIPT });
		responderErro(res, erro, 'listar os retornos de cobrança');
	}
};
