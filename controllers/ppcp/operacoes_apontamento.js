const { QueryTypes } = require('sequelize');
const dbProducao = require('../../databases/sq_producao');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const visibilidade = require('../../utils/visibilidade_producao');
const colunasGrid = require('../../utils/colunas_grid');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const permissaoPpcp = require('../../middlewares/permissao_ppcp');
const servico = require('../../services/ppcp/apontamento');
const retalho = require('../../services/ppcp/retalho');
const { ErroEstoque } = require('../../services/estoque/erro');
const filtros = require('./operacao_filtros');

/*
 * PPCP > Operações/Apontamentos (consulta de operações do desktop, TFRM_ConsultaOperacao) — API da etapa 1:
 *
 *   POST /operacoes/apontamento_lote          apontamento em lote do painel (INICIO, PAUSA, FIM), pelo serviço único
 *                                             services/ppcp/apontamento.js (mesmo modelo do apontamento direto)  400.10
 *   GET  /operacoes/painel/lista              listagem paginada e filtrada no servidor (filtros rápidos, avancado,
 *                                             colunas, ordem, somente_total)                                     400.01
 *   GET  /operacoes/painel/filtros            catálogo do filtro avançado (operacao_filtros.js)
 *   GET  /operacoes/painel/:id/resumo         prévia: operação + apontamentos, entradas, pausas, perdas, retalhos  400.01
 *   POST /operacoes/painel/:id/recurso        "Alterar Recurso" da operação { recurso_id }                       400.06
 *   POST /operacoes/painel/:id/celula         "Alterar Célula" da operação { celula_id }                         400.07
 *
 * :id = operacao_producao.ID (codificado). Visibilidade: empresas liberadas e, sem a 400.12, só as OPs do usuário
 * (utils/visibilidade_producao.js); operação fora disso responde 404.
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements = {}) => dbProducao.query(sql, { type: QueryTypes.SELECT, replacements });
const numero = (v) => Number(v) || 0;
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : v === null || v === undefined ? '' : String(v)).trim();
const { JOIN_APONTAMENTO, SITUACAO, PRODUZIDO, PERDIDO, ETAPA_ATUAL, INICIO_REAL, TERMINO_REAL, PROJETO_ID, dataSql } = filtros.sql;
const PERMISSAO_CONSULTA = '400.01';

function responderErro(res, erro, mensagemPadrao) {
	if (erro instanceof servico.ErroApontamento) return res.status(erro.status).json({ success: false, message: erro.message, ...erro.extra });
	if (erro instanceof ErroEstoque) return res.status(erro.status || 422).json({ success: false, message: erro.message, erros: erro.problemas });
	const original = erro && (erro.original || erro.parent);
	if (original && original.sqlState === '45000') return res.status(409).json({ success: false, message: original.sqlMessage || erro.message });
	console.error(`[OPERACOES/APONTAMENTO] ${mensagemPadrao}:`, erro);
	return res.status(500).json({ success: false, message: `${mensagemPadrao}. Nada foi gravado.`, error: erro && erro.message });
}

async function exigir(req, res, codigo) {
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({ success: false, message: permissaoPpcp.mensagem(codigo) });
	return false;
}

/* ================================================================== apontamento em lote */

/**
 * POST /operacoes/apontamento_lote { ids, tipo: INICIO|PAUSA|FIM, observacao?, maquinasPorOp?|maquinaId?, motivoParadaId?,
 * perdasEngenharia?: [{ opId, produtoPerda, quantidade, motivoId }], retalhosEngenharia?: [{ opId, produtoEngenharia,
 * quantidade, unidade, dimensoes, concatenacao, observacao }] } — tudo numa transação: se uma operação não permite o
 * evento, nada é gravado. Máquina escolhida: troca só o recurso da operação pelo recurso da máquina (400.06), nunca o
 * cadastro do recurso. Depois do commit: encerramento da OP pela rotina oficial (op_encerradas) e o produto do retalho.
 */
module.exports.apontamentoLote = async function (req, res) {
	try {
		const corpo = req.body || {};
		const { ids, tipo } = corpo;
		if (!Array.isArray(ids) || ids.length === 0) return res.status(400).json({ success: false, message: 'Nenhuma operação selecionada.' });
		if (!['INICIO', 'PAUSA', 'FIM'].includes(tipo)) return res.status(422).json({ success: false, message: 'Tipo de apontamento inválido: use Início, Pausa ou Fim.' });
		const opIds = [...new Set(ids.map((id) => numero(helper.verificarDecodificarPk(id))).filter((id) => id > 0))];
		if (!opIds.length || !(await visibilidade.operacoesLiberadas(req, opIds))) return res.status(404).json({ success: false, message: 'Operação não encontrada.' });

		// Máquina por operação (o painel manda "" quando não muda) ou uma máquina para todas
		const maquinas = new Map();
		if (corpo.maquinasPorOp && typeof corpo.maquinasPorOp === 'object') {
			for (const [chave, valor] of Object.entries(corpo.maquinasPorOp)) {
				const op = numero(helper.verificarDecodificarPk(chave));
				if (op && numero(valor) > 0 && opIds.includes(op)) maquinas.set(op, numero(valor));
			}
		} else if (numero(corpo.maquinaId) > 0) {
			opIds.forEach((op) => maquinas.set(op, numero(corpo.maquinaId)));
		}

		// Perdas e retalhos só no fim, de operações selecionadas
		const naSelecao = (x) => opIds.includes(numero(helper.verificarDecodificarPk(x && x.opId)));
		const perdas = tipo === 'FIM' && Array.isArray(corpo.perdasEngenharia) ? corpo.perdasEngenharia.filter((x) => naSelecao(x) && numero(x.quantidade) > 0) : [];
		const retalhos = tipo === 'FIM' && Array.isArray(corpo.retalhosEngenharia)
			? corpo.retalhosEngenharia.filter((x) => naSelecao(x) && numero(x.produtoEngenharia) > 0 && (numero(x.quantidade) > 0 || String(x.dimensoes || '').trim())) : [];
		const errosEntrada = [];
		perdas.forEach((x, i) => { if (!numero(x.produtoPerda) || !numero(x.motivoId)) errosEntrada.push(`Perda ${i + 1}: informe o componente e o motivo.`); });
		if (errosEntrada.length) return res.status(422).json({ success: false, message: errosEntrada.join(' '), erros: errosEntrada });

		// Setor de entrada do retalho (do produto acabado da OP ou o padrão de produção): sem setor, nada é gravado
		const setoresRetalho = new Map();
		for (const r of retalhos.filter((x) => numero(x.quantidade) > 0)) {
			const op = numero(helper.verificarDecodificarPk(r.opId));
			const [linha] = await consultar('SELECT PRODUCAO FROM operacao_producao WHERE ID = :id', { id: op });
			const setor = await retalho.setorDaOp(numero(linha && linha.PRODUCAO));
			if (!setor) return res.status(422).json({ success: false, message: `A ordem de produção ${linha && linha.PRODUCAO} não tem setor do produto acabado e não há setor padrão de produção: o retalho não tem onde entrar no estoque. Informe o setor na ordem (ou marque um setor padrão de produção) e aponte de novo. Nada foi gravado.` });
			setoresRetalho.set(op, setor);
		}

		const podeRecurso = maquinas.size ? await helper.verificarPermissao('400.06', req.userId) : false;
		const podeCelula = maquinas.size ? await helper.verificarPermissao('400.07', req.userId) : false;
		const momento = servico.agora();

		const resultado = await servico.emTransacao(async (t) => {
			const p = await servico.parametros(t);
			const feitos = [];
			const recusadas = [];
			const contextos = new Map();
			for (const opId of opIds) {
				const ctx = await servico.contexto({ operacaoId: opId }, { req, t, travar: true });
				if (!ctx) throw new servico.ErroApontamento(422, `A operação ${opId} não tem o registro de apontamento (cabeçalho): abra a ordem de produção no MaestriaTech desktop ou recrie as operações. Nada foi gravado.`);
				contextos.set(opId, ctx);
				const feito = { ctx, antes: { situacao: servico.nomeSituacao(ctx.SITUACAO), recurso: ctx.RECURSO_NOME || '', celula: ctx.CELULA_NOME || '' }, trocas: [] };

				if (maquinas.has(opId)) {
					const recurso = await servico.recursoDaMaquina(maquinas.get(opId), t);
					if (!recurso) throw new servico.ErroApontamento(422, `A máquina ${maquinas.get(opId)} não tem recurso cadastrado (PPCP > Cadastros > Recursos, tipo Máquina): cadastre o recurso ou escolha outra máquina. Nada foi gravado.`);
					if (recurso !== numero(ctx.COD_RECURSO)) {
						if (!podeRecurso) throw new servico.ErroApontamento(403, permissaoPpcp.mensagem('400.06'));
						const troca = await servico.alterarRecurso(ctx, recurso, t);
						feito.trocas.push(`recurso ${troca.de.nome || troca.de.codigo} → ${troca.para.nome}`);
						// Célula da máquina, só quando a operação não tem célula e o usuário pode alterar a célula
						const [maq] = await dbProducao.query(`SELECT CELULA_TRAB FROM ${bancoEmpresa.banco('producao')}.maquinas WHERE CODIGO = :m`, { replacements: { m: maquinas.get(opId) }, type: QueryTypes.SELECT, transaction: t });
						if (podeCelula && maq && numero(maq.CELULA_TRAB) && !numero(ctx.COD_CELULA_TER)) {
							const c = await servico.alterarCelula(ctx, numero(maq.CELULA_TRAB), t);
							feito.trocas.push(`célula → ${c.para.nome}`);
						}
					}
				}

				const r = await servico.eventoLote(ctx, tipo, { usuarioId: req.userId, motivoParadaId: numero(corpo.motivoParadaId), observacao: corpo.observacao }, p, t);
				if (r.erro) { recusadas.push(r.erro); continue; }
				feitos.push({ ...feito, ...r });
			}
			if (recusadas.length) {
				const acao = { INICIO: 'Início', PAUSA: 'Pausa', FIM: 'Fim' }[tipo];
				const regra = { INICIO: 'só operações não iniciadas ou pausadas', PAUSA: 'só operações em andamento', FIM: 'só operações ainda não finalizadas' }[tipo];
				throw new servico.ErroApontamento(400, `Não é possível apontar ${acao} para ${recusadas.length} operação(ões) selecionada(s): ${recusadas.join(', ')} (${regra}). Nada foi gravado.`, { erros: recusadas });
			}

			const perdasGravadas = [];
			for (const x of perdas) {
				const ctx = contextos.get(numero(helper.verificarDecodificarPk(x.opId)));
				perdasGravadas.push({ ctx, ...(await servico.registrarPerda(ctx, { produto: x.produtoPerda, quantidade: x.quantidade, motivoId: x.motivoId, usuarioId: req.userId, req, momento }, t)) });
			}
			const retalhosGravados = [];
			for (const x of retalhos) {
				const op = numero(helper.verificarDecodificarPk(x.opId));
				const ctx = contextos.get(op);
				const id = await servico.registrarRetalho(ctx, { produtoEngenharia: x.produtoEngenharia, quantidade: numero(x.quantidade) || (String(x.dimensoes || '').trim() ? 1 : 0),
					unidade: x.unidade, dimensoes: x.dimensoes, observacao: x.observacao, usuarioId: req.userId, momento }, t);
				retalhosGravados.push({ id, ctx, item: x, setor: setoresRetalho.get(op) || 0 });
			}
			return { p, feitos, perdasGravadas, retalhosGravados };
		});

		// Auditoria (depois do commit)
		const contaAvisos = [];
		for (const f of resultado.feitos) {
			const depois = { situacao: servico.nomeSituacao(f.situacao ? f.situacao.para : f.ctx.SITUACAO), recurso: f.ctx.RECURSO_NOME || '', celula: f.ctx.CELULA_NOME || '' };
			await servico.registrarAuditoria(req, f.ctx, { antes: f.antes, depois: { ...depois, ...(f.trocas.length ? { recurso: f.trocas.join('; ') } : {}) },
				descricao: `apontamento em lote (${tipo})${f.produzido ? `; produzido ${f.produzido}` : ''}${f.contaPagar && f.contaPagar.gerada ? `; conta a pagar ${f.contaPagar.codigo}` : ''}` });
			await require('./apontamento').auditarCascata(req, f.ctx, f.cascata);
			if (f.contaPagar && f.contaPagar.motivo) contaAvisos.push(f.contaPagar.motivo);
		}
		for (const x of resultado.perdasGravadas) {
			await servico.registrarAuditoria(req, x.ctx, { acao: 'A', antes: {}, depois: { perda: `${x.quantidade} de ${x.produto} - ${x.descricao || ''} (${x.motivo}), baixado do setor ${x.setor}` }, descricao: 'perda apontada' });
		}

		// Encerramento da OP (última operação finalizada) pela rotina oficial
		const opsEncerradas = [];
		if (tipo === 'FIM') {
			for (const producao of [...new Set(resultado.feitos.map((f) => f.ctx.PRODUCAO))]) {
				const r = await servico.encerrarOpSeUltima(producao, resultado.p, req);
				if (r) opsEncerradas.push(r);
			}
		}

		// Retalhos: produto, unidade e entrada no estoque (depois do commit; falha vira aviso)
		const avisos = [...contaAvisos];
		const retalhosProcessados = [];
		let grupoId = null;
		for (const r of resultado.retalhosGravados) {
			const qtd = numero(r.item.quantidade) || (String(r.item.dimensoes || '').trim() ? 1 : 0);
			let novo = null;
			try {
				if (grupoId === null) grupoId = await retalho.grupoRetalho();
				novo = await retalho.criarProduto({ producao: r.ctx.PRODUCAO, produtoEngenharia: numero(r.item.produtoEngenharia), quantidade: qtd, unidade: r.item.unidade,
					concatenacao: String(r.item.concatenacao || '').trim() || '- Retalho', setor: r.setor, momento, req, grupoId });
				await dbProducao.query('UPDATE apon_retalho SET PRODUTO_RETALHO = :p WHERE ID = :id', { replacements: { p: novo.codigo, id: r.id } }).catch(() => {});
			} catch (erro) {
				console.error('[OPERACOES/APONTAMENTO] Erro ao criar o produto do retalho:', erro);
				avisos.push(`Retalho da ordem ${r.ctx.PRODUCAO} (ref. ${r.item.produtoEngenharia}): ${erro && erro.message ? erro.message : 'não foi possível criar o produto/entrada no estoque'}`);
			}
			const etiqueta = await retalho.dadosEtiqueta(r.ctx.PRODUCAO).catch(() => ({}));
			const [origem] = await consultar(`SELECT TRIM(DESCRICAO) d FROM ${PUB()}.cad_prod WHERE CODIGO = :c`, { c: numero(r.item.produtoEngenharia) }).catch(() => []);
			retalhosProcessados.push({
				codigo: novo ? novo.codigo : numero(r.item.produtoEngenharia), descricao: novo ? novo.descricao : (origem ? origem.d : ''),
				quantidade: qtd, unidade: r.item.unidade || 'UN', dimensoes: r.item.dimensoes || '', observacao: r.item.observacao || '',
				producao: r.ctx.PRODUCAO, novo_produto: !!novo, ...etiqueta, empresa_nome_fantasia: etiqueta.nome_fantasia || '',
			});
		}

		res.json({
			success: true,
			message: `Apontamento em lote (${tipo}) realizado com sucesso para ${resultado.feitos.length} operação(ões).${avisos.length ? ` Atenção: ${avisos.join('; ')}` : ''}`,
			retalhos: retalhosProcessados,
			perdas: resultado.perdasGravadas.map((x) => ({ producao: x.ctx.PRODUCAO, produto: x.produto, quantidade: x.quantidade, setor: x.setor })),
			op_encerradas: opsEncerradas,
			avisos,
		});
	} catch (erro) {
		responderErro(res, erro, 'Erro ao executar o apontamento em lote');
	}
};

/* ================================================================== alterar recurso / célula */

async function trocar(req, res, { permissao, campo, rotulo, executar }) {
	try {
		if (!(await exigir(req, res, permissao))) return;
		const opId = numero(helper.verificarDecodificarPk(req.params.id));
		const valor = numero(helper.verificarDecodificarPk((req.body || {})[campo]));
		if (!valor) return res.status(422).json({ success: false, message: `Escolha ${rotulo}.`, erros: [campo] });
		const r = await servico.emTransacao(async (t) => {
			const ctx = await servico.contexto({ operacaoId: opId }, { req, t, travar: true });
			if (!ctx) throw new servico.ErroApontamento(404, 'Operação não encontrada.');
			return { ctx, ...(await executar(ctx, valor, t)) };
		});
		const chave = campo === 'recurso_id' ? 'recurso' : 'celula';
		await servico.registrarAuditoria(req, r.ctx, { antes: { [chave]: r.de.nome || String(r.de.codigo || '') }, depois: { [chave]: r.para.nome }, descricao: `alterar ${rotulo}` });
		res.json({ success: true, message: `${chave === 'recurso' ? 'Recurso da operação alterado' : 'Célula de trabalho da operação alterada'} para ${r.para.codigo} - ${r.para.nome}.`, data: r.para });
	} catch (erro) {
		responderErro(res, erro, `Erro ao alterar ${rotulo} da operação`);
	}
}

/** POST /operacoes/painel/:id/recurso { recurso_id } — só a operação (operacao_producao.COD_RECURSO). */
module.exports.alterarRecurso = (req, res) => trocar(req, res, { permissao: '400.06', campo: 'recurso_id', rotulo: 'o recurso', executar: servico.alterarRecurso });
/** POST /operacoes/painel/:id/celula { celula_id } — só a operação (operacao_producao.COD_CELULA_TER). */
module.exports.alterarCelula = (req, res) => trocar(req, res, { permissao: '400.07', campo: 'celula_id', rotulo: 'a célula de trabalho', executar: servico.alterarCelula });

/* ================================================================== listagem */

const SELECT_LISTA = () => `
	SELECT op.ID id_operacao, a.ID_REGISTRO id_registro, p.CODIGO producao, TRIM(p.COD_PRODUCAO) cod_producao, p.PRODUTO produto, TRIM(pr.DESCRICAO) produto_descricao,
		NULLIF(TRIM(pr.NUM_ORIGINAL), '') referencia, ${SITUACAO} situacao, p.SITUACAO situacao_op, TRIM(op.COD_BARRAS) cod_barras,
		COALESCE(NULLIF(CONVERT(TRIM(op.DESCRICAO) USING utf8mb4), ''), CONCAT('Operação ', op.SEQUENCIA)) operacao, op.SEQUENCIA prioridade,
		COALESCE(NULLIF(a.OPERACAO, 0), op.CODIGO_OP) operacao_codigo,
		TIME_FORMAT(op.TEMPO_PREV, '%H:%i') tempo_previsto, TIME_FORMAT(a.TEMPO_GASTO, '%H:%i') tempo_gasto,
		${PRODUZIDO} produzido, ${PERDIDO} perdido, op.COD_RECURSO recurso_id, TRIM(r.NOME) recurso, NULLIF(r.COD_TIPO, 0) maquina_id, op.COD_CELULA_TER celula_id, TRIM(ce.NOME) celula, ce.TIPO celula_tipo,
		p.QUANTIDADE quantidade_op, p.FILIAL filial, ${dataSql('op.DATA_INICIO')} inicio_previsto, ${dataSql('op.DATA_FIM')} fim_previsto,
		DATE_FORMAT(${INICIO_REAL}, '%Y-%m-%d %H:%i') inicio_real, DATE_FORMAT(${TERMINO_REAL}, '%Y-%m-%d %H:%i') termino_real
	FROM operacao_producao op
	JOIN producoes p ON p.CODIGO = op.PRODUCAO
	${JOIN_APONTAMENTO}
	LEFT JOIN recursos r ON r.CODIGO = op.COD_RECURSO
	LEFT JOIN celulas_trab ce ON ce.CODIGO = op.COD_CELULA_TER
	LEFT JOIN ${PUB()}.cad_prod pr ON pr.CODIGO = p.PRODUTO`;

const ORDENACOES = {
	producao: 'p.CODIGO', cod_producao: 'p.COD_PRODUCAO', produto: 'p.PRODUTO', produto_descricao: 'pr.DESCRICAO', operacao_codigo: 'operacao_codigo', situacao: 'situacao', situacao_op: 'p.SITUACAO',
	cod_barras: 'op.COD_BARRAS', operacao: 'operacao', prioridade: 'op.SEQUENCIA', tempo_previsto: 'op.TEMPO_PREV', tempo_gasto: 'a.TEMPO_GASTO',
	produzido: 'produzido', perdido: 'perdido', recurso: 'r.NOME', celula: 'ce.NOME', quantidade_op: 'p.QUANTIDADE',
	inicio_previsto: 'op.DATA_INICIO', fim_previsto: 'op.DATA_FIM', inicio_real: 'inicio_real', termino_real: 'termino_real',
};
const SITUACAO_FILTRO = { nao_iniciada: 'NAO INICIADA', em_andamento: 'EM ANDAMENTO', pausada: 'PAUSADA', finalizada: 'FINALIZADO' };
const CAMPO_DATA = { inicio_previsto: 'op.DATA_INICIO', fim_previsto: 'op.DATA_FIM', inicio_real: INICIO_REAL, termino_real: TERMINO_REAL, inicio_op: 'p.INICIO' };
const escaparLike = (v) => `%${String(v).replace(/[\\%_]/g, (c) => '\\' + c)}%`;

/**
 * Filtros rápidos da tela (os da consulta do desktop + os do painel): texto, célula, recurso, situação, situação da OP,
 * produto, código interno (número da OP), código da produção, cód. barras, projeto, pedido, período e "somente etapa
 * atual" (a primeira operação ainda não finalizada de cada OP).
 */
function filtrosRapidos(q) {
	const where = [];
	const repl = {};
	const busca = String(q.texto || '').trim().slice(0, 100);
	if (busca) {
		repl.like = escaparLike(busca);
		const partes = ['p.COD_PRODUCAO LIKE :like', 'pr.DESCRICAO LIKE :like', 'op.COD_BARRAS LIKE :like', 'op.DESCRICAO LIKE :like'];
		if (/^\d{1,10}$/.test(busca)) { repl.numeroBusca = Number(busca); partes.push('p.CODIGO = :numeroBusca'); }
		where.push(`(${partes.join(' OR ')})`);
	}
	const lista = (v) => String(v === undefined || v === null ? '' : v).split(',').map((x) => numero(helper.verificarDecodificarPk(x.trim()))).filter((x) => x > 0);
	const celulas = lista(q.celula);
	if (celulas.length) { where.push('op.COD_CELULA_TER IN (:celulas)'); repl.celulas = celulas; }
	const recursos = lista(q.recurso);
	if (recursos.length) { where.push('op.COD_RECURSO IN (:recursos)'); repl.recursos = recursos; }
	const situacoes = String(q.situacao || '').split(',').map((s) => SITUACAO_FILTRO[s.trim()]).filter(Boolean);
	if (String(q.situacao || '') === 'abertas') where.push(`${SITUACAO} <> 'FINALIZADO'`);
	else if (situacoes.length) { where.push(`${SITUACAO} IN (:situacoes)`); repl.situacoes = situacoes; }
	if (['A', 'E'].includes(q.situacao_op)) { where.push('p.SITUACAO = :situacaoOp'); repl.situacaoOp = q.situacao_op; }
	const produto = numero(helper.verificarDecodificarPk(q.produto));
	if (produto > 0) { where.push('p.PRODUTO = :produto'); repl.produto = produto; }
	if (/^\d{1,10}$/.test(String(q.producao || '').trim())) { where.push('p.CODIGO = :producao'); repl.producao = Number(q.producao); }
	const codProducao = String(q.cod_producao || '').trim().slice(0, 50);
	if (codProducao) { where.push('p.COD_PRODUCAO LIKE :codProducao'); repl.codProducao = escaparLike(codProducao); }
	const codBarras = String(q.cod_barras || '').trim().slice(0, 50);
	if (codBarras) { where.push('op.COD_BARRAS LIKE :codBarras'); repl.codBarras = escaparLike(codBarras); }
	const projeto = numero(helper.verificarDecodificarPk(q.projeto));
	if (projeto > 0) { where.push(`${PROJETO_ID()} = :projeto`); repl.projeto = projeto; }
	if (/^\d{1,10}$/.test(String(q.pedido || '').trim())) {
		where.push(`EXISTS (SELECT 1 FROM ped_prod pp LEFT JOIN ${PRI()}.cad_orca o ON o.CODIGO = pp.PEDIDO WHERE pp.PRODUCAO = p.CODIGO AND (pp.PEDIDO = :pedido OR o.ID_INTERNA = :pedido))`);
		repl.pedido = Number(q.pedido);
	}
	const campoData = CAMPO_DATA[q.campo_data] || CAMPO_DATA.inicio_previsto;
	if (/^\d{4}-\d{2}-\d{2}$/.test(String(q.data_inicial || ''))) { where.push(`${campoData} >= :di`); repl.di = q.data_inicial; }
	if (/^\d{4}-\d{2}-\d{2}$/.test(String(q.data_final || ''))) { where.push(`${campoData} <= :df`); repl.df = `${q.data_final} 23:59:59`; }
	if (q.etapa_atual === 'S' || q.etapa_atual === '1' || q.etapa_atual === 'true') where.push(ETAPA_ATUAL);
	return { where, repl };
}

/** GET /operacoes/painel/lista — mesmos parâmetros das outras listagens (limit/offset, ordem, colunas, avancado, somente_total). */
module.exports.lista = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSAO_CONSULTA))) return;
		const q = req.query;
		const { where, repl } = filtrosRapidos(q);
		let sqlWhere = `WHERE 1 = 1${await visibilidade.condicao(req, 'p', { proprias: true })}${where.length ? ` AND ${where.join(' AND ')}` : ''}`;
		if (q.avancado) {
			try {
				const avancado = compilar(q.avancado, filtros.campos(), { permitido: await filtros.permitido(req) });
				if (avancado.sql) { sqlWhere += ` AND ${avancado.sql}`; Object.assign(repl, avancado.repl); }
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		const COLUNAS = filtros.colunas();
		const colunas = q.colunas ? colunasGrid.colunasValidas(COLUNAS, q.colunas, await filtros.permitido(req)) : [];
		let order = 'p.CODIGO DESC, op.SEQUENCIA';
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			const expressao = pedida && (ORDENACOES[pedida.campo] || colunasGrid.ordemDa(COLUNAS, colunas, pedida.campo));
			if (expressao) order = `${expressao} ${String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC'}, p.CODIGO DESC, op.SEQUENCIA`;
		} catch (e) { /* ordem inválida: a padrão */ }

		const [{ total }] = await consultar(`SELECT COUNT(*) total FROM operacao_producao op JOIN producoes p ON p.CODIGO = op.PRODUCAO ${JOIN_APONTAMENTO}
			LEFT JOIN ${PUB()}.cad_prod pr ON pr.CODIGO = p.PRODUTO ${sqlWhere}`, repl);
		if (q.somente_total === '1') return res.json({ total });

		let limite = '';
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		if (limit > 0) { limite = ' LIMIT :limit OFFSET :offset'; repl.limit = Math.min(limit, 5000); repl.offset = Math.max(parseInt(q.offset, 10) || 0, 0); }
		const select = SELECT_LISTA().replace('\n\tFROM operacao_producao op', `${colunasGrid.selectExtra(COLUNAS, colunas)}\n\tFROM operacao_producao op`);
		const data = await consultar(`${select} ${sqlWhere} ORDER BY ${order}${limite}`, repl);
		data.forEach((r) => {
			r.id = helper.verificarCodificarPk(r.id_operacao);
			['produzido', 'perdido', 'quantidade_op'].forEach((k) => { r[k] = numero(r[k]); });
			r.situacao_texto = filtros.SITUACOES[r.situacao] || r.situacao;
		});
		res.json({ total, data });
	} catch (erro) {
		console.error('Erro ao listar as operações:', erro);
		res.status(500).json({ message: 'Erro ao listar as operações.' });
	}
};

module.exports.filtros = (req, res) => filtros.catalogo(req, res);

/* ================================================================== prévia / detalhe */

/** GET /operacoes/painel/:id/resumo — a operação com apontamentos, entradas, pausas, observações, perdas e retalhos. */
module.exports.resumo = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSAO_CONSULTA))) return;
		const opId = numero(helper.verificarDecodificarPk(req.params.id));
		const [op] = await consultar(`${SELECT_LISTA().replace('\n\tFROM operacao_producao op', `, a.OBSERVACAO observacao, TRIM(p.LOTE) lote,
			(SELECT COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) FROM ${PRI()}.empresas e WHERE e.FILIAL = p.FILIAL) empresa, p.URGENTE urgente
			FROM operacao_producao op`)} WHERE op.ID = :id ${await visibilidade.condicao(req, 'p', { proprias: true })}`, { id: opId });
		if (!op) return res.status(404).json({ success: false, message: 'Operação não encontrada.' });
		const cb = op.cod_barras;
		const comUsuario = async (tabela) => require('../../services/ppcp/roteiro').temColuna(tabela, 'USUARIO_ID');
		const usuario = async (tabela, alias) => ((await comUsuario(tabela)) ? `, ${alias}.USUARIO_ID usuario_id, (SELECT COALESCE(NULLIF(TRIM(v.APELIDO), ''), v.NOME) FROM ${PUB()}.cad_vend v WHERE v.CODIGO = ${alias}.USUARIO_ID) usuario` : '');
		const [apontamentos, entradas, paradas, perdas] = await Promise.all([
			consultar(`SELECT d.ID_APONTAMENTO id, DATE_FORMAT(d.DATA_INICIO, '%Y-%m-%d') data_inicio, d.HORA_INICIO hora_inicio, DATE_FORMAT(d.DATA_FIM, '%Y-%m-%d') data_fim, d.HORA_FIM hora_fim,
				d.PRODUZIDO produzido, d.PERDIDO perdido, d.COD_FORNECEDOR fornecedor_id, TRIM(f.RAZAO_SOCIAL) fornecedor, TRIM(d.COD_BARRAS_APONTAMENTO) cod_barras_apontamento,
				TRIM(d.COD_BARRAS_ENTRADA) cod_barras_entrada${await usuario('apontamento_detalhe', 'd')}
				FROM apontamento_detalhe d LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = d.COD_FORNECEDOR AND d.COD_FORNECEDOR > 0
				WHERE d.LIG_ID_OPERACAO = :cb ORDER BY d.DATA_INICIO, d.HORA_INICIO`, { cb }),
			consultar(`SELECT e.ID_ENTRADA id, e.QUANTIDADE quantidade, DATE_FORMAT(e.DATA_ENTRADA, '%Y-%m-%d') data, e.HORA_ENTRADA hora, e.COD_FORNECEDOR fornecedor_id, TRIM(f.RAZAO_SOCIAL) fornecedor,
				TRIM(e.COD_BARRAS_ENTRADA) cod_barras_entrada${await usuario('apontamento_entrada', 'e')}
				FROM apontamento_entrada e LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = e.COD_FORNECEDOR AND e.COD_FORNECEDOR > 0
				WHERE e.LIG_ID_OPERACAO = :cb ORDER BY e.DATA_ENTRADA DESC, e.HORA_ENTRADA`, { cb }),
			consultar(`SELECT x.ID_PARADA id, x.LIG_ID_STATUS motivo_id, TRIM(s.DESCRICAO) motivo, s.COR cor, DATE_FORMAT(x.DATA_INICIO, '%Y-%m-%d') data_inicio, x.HORA_INICIO hora_inicio, x.HORA_FIM hora_fim
				${await usuario('apontamento_parada', 'x')}
				FROM apontamento_parada x LEFT JOIN ${PUB()}.cad_status s ON s.CODIGO = x.LIG_ID_STATUS WHERE x.LIG_ID_OPERACAO = :cb ORDER BY x.ID_PARADA DESC`, { cb }),
			// apon_perda como o desktop: PRODUTO_ORIGINAL = componente perdido, PRODUTO_PERDA = produto destino
			consultar(`SELECT ap.ITEM item, ap.PRODUTO_ORIGINAL produto, TRIM(pr.DESCRICAO) descricao, ap.QTDE quantidade, TRIM(m.DESCRICAO) motivo
				FROM apon_perda ap LEFT JOIN ${PUB()}.cad_prod pr ON pr.CODIGO = ap.PRODUTO_ORIGINAL LEFT JOIN motivo_perda m ON m.CODIGO = ap.MOTIVO
				WHERE ap.PRODUCAO = :producao ORDER BY ap.ITEM`, { producao: op.producao }).catch(() => []),
		]);
		const retalhos = await consultar(`SELECT ar.ID id, ar.PRODUTO_ENGENHARIA produto, TRIM(pr.DESCRICAO) descricao, ar.QTDE quantidade, ar.UNIDADE unidade, ar.DIMENSOES dimensoes,
			ar.OBSERVACAO observacao, DATE_FORMAT(ar.DATA_HORA, '%Y-%m-%d %H:%i') data_hora
			FROM apon_retalho ar LEFT JOIN ${PUB()}.cad_prod pr ON pr.CODIGO = ar.PRODUTO_ENGENHARIA WHERE ar.OPERACAO_PRODUCAO_ID = :id ORDER BY ar.ID`, { id: opId }).catch(() => []);
		const cod = (lista, ...chaves) => lista.forEach((l) => chaves.forEach((k) => { if (l[k] !== undefined && l[k] !== null && numero(l[k])) l[k] = helper.verificarCodificarPk(l[k]); }));
		apontamentos.forEach((a) => { a.produzido = numero(a.produzido); a.perdido = numero(a.perdido); a.em_andamento = !a.hora_fim; });
		entradas.forEach((e) => { e.quantidade = numero(e.quantidade); });
		paradas.forEach((x) => { x.em_andamento = !x.hora_fim; });
		cod(apontamentos, 'id', 'fornecedor_id'); cod(entradas, 'id', 'fornecedor_id'); cod(paradas, 'id', 'motivo_id');
		res.json({
			success: true,
			data: {
				...op, id: helper.verificarCodificarPk(op.id_operacao), produzido: numero(op.produzido), perdido: numero(op.perdido), quantidade_op: numero(op.quantidade_op),
				observacao: texto(op.observacao), situacao_texto: filtros.SITUACOES[op.situacao] || op.situacao,
				apontamentos, entradas, paradas, perdas: perdas.map((x) => ({ ...x, quantidade: numero(x.quantidade) })), retalhos,
			},
		});
	} catch (erro) {
		console.error('Erro ao carregar o resumo da operação:', erro);
		res.status(500).json({ success: false, message: 'Erro ao carregar a operação.' });
	}
};

module.exports.filtrosRapidos = filtrosRapidos;
