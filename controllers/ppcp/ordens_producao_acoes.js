const { QueryTypes } = require('sequelize');
const dbProducao = require('../../databases/sq_producao');
const dbPrincipal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const auditoria = require('../../utils/auditoria');
const visibilidade = require('../../utils/visibilidade_producao');
const { mensagem } = require('../../middlewares/permissao_ppcp');
const consulta = require('./ordens_producao_consulta');
const encerramento = require('./ordens_producao_encerramento');
const estoqueMovimento = require('../../services/estoque/movimento');
const filiaisLiberada = (req, filial) => require('../../utils/filiais_usuario').liberada(req, filial);

/*
 * Ações do menu "Mais ações" da tela PPCP > Ordens de produção, portadas da consulta de ordens de produção do
 * SAX desktop (u_consultaOrdemProducao.pas / u_dm_ordem_producao.pas). Permissões conferidas na rota
 * (middlewares/permissao_ppcp.js); toda gravação é registrada na auditoria (tabela producoes).
 *
 *   POST   /ordens_producao/:id/estornar        424.07  reabre a OP encerrada e desfaz o movimento de estoque do encerramento
 *   GET    /ordens_producao/:id/encerramento_parcial          424.08  o que o encerramento parcial vai dar entrada
 *   POST   /ordens_producao/:id/encerramento_parcial          424.08  encerra parcialmente
 *   GET    /ordens_producao/:id/encerramento_parcial/estorno  424.09  o último encerramento parcial
 *   POST   /ordens_producao/:id/encerramento_parcial/estorno  424.09  estorna o último encerramento parcial
 *   DELETE /ordens_producao/:ids?motivo=        424.11  exclui OPs sem uso (tudo ou nada; 409 com os motivos)
 *   GET    /ordens_producao/:id/etiquetas       400.08  quantidade da OP e etiquetas já impressas
 *   POST   /ordens_producao/:id/etiquetas       400.08  registra a impressão (acima da quantidade da OP exige 703.01)
 *   GET    /ordens_producao/:id/relatorio       424.04  dados do relatório da OP (reimpressão exige 424.10)
 */

const PUB = () => bancoEmpresa.banco('publico');
const consultar = (db, sql, replacements = {}, transaction = null) => db.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (db, sql, replacements, transaction) => db.query(sql, { replacements, transaction });
const numero = (v) => Number(v) || 0;
const qtd = (v) => numero(v).toLocaleString('pt-BR', { maximumFractionDigits: 3 });

// Estorno e exclusão: serviço único (services/ppcp/ordem_producao_reversao.js); aqui só a parte HTTP e a visibilidade
const reversao = require('../../services/ppcp/ordem_producao_reversao');
const { lerProducao, registroLog, LOG, ROTULOS } = reversao;

async function idVisivel(req, res) {
	return consulta.interno.idVisivel(req, res);
}

/**
 * POST /ordens_producao/:id/estornar — Estornar (424.07), como btnEstornarClick + EstornarLancamentoEstoque do desktop:
 * reabre a OP (situação Aberta, término zerado), devolve ao estoque dos setores o que o encerramento movimentou
 * (cada movimento de produção da OP no sentido inverso: entrada vira saída e vice-versa), apaga esses movimentos e
 * desmarca os apontamentos encerrados parcialmente. Tudo numa transação.
 * Diferenças do desktop (correções): o desktop apaga só os movimentos P/PU mas devolve também PP/PSD/PST/PED (e soma de
 * volta até as entradas PSD/PED); aqui cada movimento é desfeito no seu sentido e apagado. As situações das operações
 * não são alteradas (o desktop volta todas para "EM ANDAMENTO"). Com lote/série, a OP encerrada pelo SAX Web volta os lotes
 * pelo log da rotina de estoque; a encerrada pelo desktop com lotes é estornada só no desktop.
 */
module.exports.estornar = async function (req, res) {
	try {
		const id = await idVisivel(req, res);
		if (id === null) return;
		const r = await reversao.estornarOrdem(id, { req });
		res.json({ success: true, message: r.mensagem, movimentos: r.movimentos, custo_medio_restaurado: r.custo_medio_restaurado });
	} catch (erro) {
		if (erro instanceof reversao.ErroOrdem && erro.status === 404) return consulta.interno.naoEncontrada(res, req.params.id);
		if (erro instanceof reversao.ErroOrdem) return res.status(erro.status).json({ message: erro.message, ...erro.extra });
		if (estoqueMovimento.responderErro(res, erro)) return;
		console.error('Erro ao estornar a ordem de produção:', erro);
		res.status(500).json({ message: 'Não foi possível estornar a ordem de produção agora. Nada foi alterado.' });
	}
};

// Encerramento parcial e o estorno dele: regras em services/ppcp/encerramento_parcial.js; aqui só HTTP e visibilidade
const parcial = require('../../services/ppcp/encerramento_parcial');
const rotaParcial = (acao, executarAcao) => async function (req, res) {
	try {
		const id = await idVisivel(req, res);
		if (id === null) return;
		const { mensagem: message, ...dados } = await executarAcao(id, req);
		res.json(message ? { success: true, message, ...dados } : dados);
	} catch (erro) {
		if (erro instanceof parcial.ErroParcial) return res.status(erro.status).json({ message: erro.message, ...erro.extra });
		if (estoqueMovimento.responderErro(res, erro)) return;
		console.error(`Erro ao ${acao}:`, erro);
		res.status(500).json({ message: `Não foi possível ${acao} agora. Nada foi alterado.` });
	}
};
module.exports.parcialPrevia = rotaParcial('carregar o encerramento parcial', (id, req) => parcial.prever(id, { req }));
module.exports.parcialEncerrar = rotaParcial('fazer o encerramento parcial', (id, req) => {
	const c = req.body || {};
	return parcial.encerrarParcial(id, { req, setorAcabado: c.setor_acabado, apontamentos: c.apontamentos, lotes: c.lotes });
});
module.exports.parcialEstornoPrevia = rotaParcial('carregar o encerramento parcial', (id) => parcial.preverEstorno(id));
module.exports.parcialEstornar = rotaParcial('estornar o encerramento parcial', (id, req) => parcial.estornarParcial(id, { req, apontamento: (req.body || {}).apontamento }));

/**
 * DELETE /ordens_producao/:ids?motivo= — Excluir (424.11), como btnExcluirClick do desktop: OP encerrada, com
 * apontamentos, entradas, pausas, movimento de estoque, separação ou lote/série não é excluída (409 com os motivos,
 * e nenhuma é excluída). O motivo (mínimo de 20 caracteres) é obrigatório, como no desktop, e vai para o log.
 * Sem uso, apaga a OP e os dependentes numa transação: operações (apontamento, operacao_producao), componentes
 * (ajuste_empenho, apon_perda), pedidos de origem (ped_prod), características (carac_prod) e etiquetas_producoes.
 * O pedido de venda não muda (só o vínculo com a produção é removido), como no desktop.
 */
module.exports.excluir = async function (req, res) {
	try {
		const ids = [...new Set(String(req.params.id || '').split(',').map((v) => Number(helper.verificarDecodificarPk(v.trim()))).filter((v) => Number.isInteger(v) && v > 0))];
		for (const id of ids) {
			if (!(await visibilidade.liberada(req, id, { proprias: true }))) return consulta.interno.naoEncontrada(res, id);
		}
		const r = await reversao.excluirOrdens(ids, { req, motivo: req.query.motivo || (req.body && req.body.motivo) });
		res.json({ success: true, message: r.mensagem });
	} catch (erro) {
		if (erro instanceof reversao.ErroOrdem && erro.status === 404) return res.status(404).json({ message: erro.message });
		if (erro instanceof reversao.ErroOrdem) return res.status(erro.status).json({ message: erro.message, ...erro.extra });
		console.error('Erro ao excluir ordens de produção:', erro);
		res.status(500).json({ message: 'Não foi possível excluir as ordens de produção agora.' });
	}
};

async function etiquetasImpressas(id) {
	const [r] = await consultar(dbProducao, 'SELECT COALESCE(SUM(QUANTIDADE_ETIQUETAS_IMPRESSAS), 0) impressas FROM etiquetas_producoes WHERE PRODUCOES_ID = :id', { id });
	return numero(r.impressas);
}

/** GET /ordens_producao/:id/etiquetas — dados para a impressão das etiquetas do produto da OP. */
module.exports.etiquetasInfo = async function (req, res) {
	try {
		const id = await idVisivel(req, res);
		if (id === null) return;
		const op = await consulta.lerOrdem(id);
		if (!op) return consulta.interno.naoEncontrada(res, req.params.id);
		const [lote] = await consultar(dbPrincipal, `SELECT TRIM(COALESCE(NULLIF(ls.LOTE, ''), ls.SERIE)) lote FROM mvto_lotes_series m
			JOIN ${PUB()}.lotes_series ls ON ls.CODIGO = m.LOTE_SERIE WHERE m.PRODUCAO_ID = :id LIMIT 1`, { id }).catch(() => []);
		res.json({
			codigo: op.codigo, produto: op.produto, produto_descricao: op.produto_descricao, referencia: op.referencia, num_fabricante: op.num_fabricante,
			unidade: op.unidade, quantidade: op.quantidade, inicio: op.inicio, termino: op.termino, lote: (lote && lote.lote) || op.lote || '',
			impressas: await etiquetasImpressas(id),
			pode_exceder: await helper.verificarPermissao('703.01', req.userId),
		});
	} catch (erro) {
		console.error('Erro ao ler as etiquetas da ordem de produção:', erro);
		res.status(500).json({ message: 'Não foi possível carregar as etiquetas agora.' });
	}
};

/**
 * POST /ordens_producao/:id/etiquetas { quantidade } — registra a impressão, como uImpressaoEtiquetaOrdemProducao:
 * se as já impressas + as novas passarem da quantidade da OP, exige 703.01 (Imprimir quantidade superior de
 * etiquetas). Soma em etiquetas_producoes e registra no log.
 */
module.exports.etiquetasRegistrar = async function (req, res) {
	try {
		const id = await idVisivel(req, res);
		if (id === null) return;
		const quantidade = parseInt(req.body && req.body.quantidade, 10);
		if (!(quantidade > 0 && quantidade <= 10000)) return res.status(422).json({ message: 'Informe a quantidade de etiquetas (de 1 a 10.000).' });
		const op = await lerProducao(id);
		if (!op) return consulta.interno.naoEncontrada(res, req.params.id);
		const impressas = await etiquetasImpressas(id);
		if (impressas + quantidade > numero(op.QUANTIDADE) && !(await helper.verificarPermissao('703.01', req.userId))) {
			return res.status(403).json({
				message: `As etiquetas já impressas (${impressas}) mais as que deseja imprimir (${quantidade}) passam da quantidade da produção (${qtd(op.QUANTIDADE)}).<br><br>${mensagem('703.01')}`,
			});
		}
		const [existe] = await consultar(dbProducao, 'SELECT ID FROM etiquetas_producoes WHERE PRODUCOES_ID = :id LIMIT 1', { id });
		if (existe) {
			await executar(dbProducao, 'UPDATE etiquetas_producoes SET QUANTIDADE_ETIQUETAS_IMPRESSAS = QUANTIDADE_ETIQUETAS_IMPRESSAS + :quantidade WHERE ID = :registro', { quantidade, registro: existe.ID });
		} else {
			await executar(dbProducao, 'INSERT INTO etiquetas_producoes (PRODUCOES_ID, QUANTIDADE_ETIQUETAS, QUANTIDADE_ETIQUETAS_IMPRESSAS) VALUES (:id, :total, :quantidade)',
				{ id, total: Math.round(numero(op.QUANTIDADE)), quantidade });
		}
		await auditoria.registrar(req, {
			...LOG, registroId: id, acao: 'A', antes: { etiquetas_impressas: String(impressas) }, depois: { etiquetas_impressas: String(impressas + quantidade) },
			rotulos: ROTULOS, descricao: `impressão de ${quantidade} etiqueta(s)`,
		});
		res.json({ success: true, impressas: impressas + quantidade });
	} catch (erro) {
		console.error('Erro ao registrar as etiquetas da ordem de produção:', erro);
		res.status(500).json({ message: 'Não foi possível registrar a impressão das etiquetas agora.' });
	}
};

/**
 * GET /ordens_producao/:id/relatorio — dados do relatório da OP (relatorioModeloOrdemDeProducao.fr3 do desktop):
 * cabeçalho, componentes, roteiro de operações e pedidos. Como o desktop (ImprimeRelatorioLOG), cada emissão fica
 * em impressao_relatorios e a reimpressão exige 424.10 (Reimprimir relatórios).
 */
module.exports.relatorio = async function (req, res) {
	try {
		const id = await idVisivel(req, res);
		if (id === null) return;
		const op = await consulta.lerOrdem(id);
		if (!op) return consulta.interno.naoEncontrada(res, req.params.id);

		const DESCRICAO = 'SAX Web - Ordem de produção';
		const [anterior] = await consultar(dbPrincipal, `SELECT COUNT(*) qtd FROM impressao_relatorios
			WHERE MODULO = 'PCP' AND REGISTRO_ID = :registro AND FILTRO_ID = 'codigo' AND (DESCRICAO_RELATORIO = :descricao OR DESCRICAO_RELATORIO LIKE '%rdem de Produ%')`,
		{ registro: String(id), descricao: DESCRICAO }).catch(() => [{ qtd: 0 }]);
		const reimpressao = numero(anterior.qtd) > 0;
		if (reimpressao && !(await helper.verificarPermissao('424.10', req.userId))) {
			return res.status(403).json({ message: `O relatório desta ordem de produção já foi emitido.<br><br>${mensagem('424.10')}` });
		}
		await executar(dbPrincipal, `INSERT INTO impressao_relatorios (USUARIO_ID, MODULO, DESCRICAO_RELATORIO, FR3_ID, DATA_IMPRESSAO, COMPUTADOR, REGISTRO_ID, FILTRO_ID)
			VALUES (:usuario, 'PCP', :descricao, 0, NOW(), 'SAX Web', :registro, 'codigo')`, { usuario: Number(req.userId) || 0, descricao: DESCRICAO, registro: String(id) })
			.catch((e) => console.error('Relatório da OP: não foi possível registrar a emissão', e.message));

		const [operacoes, componentes, pedidos, [empresa]] = await Promise.all([
			consulta.interno.lerOperacoes(id), consulta.interno.lerComponentes(id), consulta.interno.lerPedidos(id),
			consultar(dbPrincipal, `SELECT TRIM(RAZAO_SOCIAL) razao_social, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ) nome FROM empresas WHERE FILIAL = :filial`, { filial: op.filial }),
		]);
		res.json({ ...op, empresa_dados: empresa || null, operacoes, componentes, pedidos, reimpressao });
	} catch (erro) {
		console.error('Erro ao montar o relatório da ordem de produção:', erro);
		res.status(500).json({ message: 'Não foi possível montar o relatório da ordem de produção agora.' });
	}
};

/**
 * POST /ordens_producao/:id/saldo (424.02) — "criar uma nova produção baseada nessa com o restante que falta", como o
 * Encerrar da consulta do desktop (TotalAProduzir): depois de encerrar uma OP que produziu menos que a quantidade, cria
 * uma OP nova do mesmo produto com o restante. A OP nova é gerada pelo mesmo serviço do Gerador de OPs (roteiro padrão
 * do produto, operações e empenho proporcional da estrutura), na empresa da OP original; os pedidos de venda não são
 * copiados (no desktop a OP nova também começa sem pedidos). Uma OP de saldo por ordem.
 */
module.exports.criarSaldo = async function (req, res) {
	try {
		const id = await idVisivel(req, res);
		if (id === null) return;
		const op = await lerProducao(id);
		if (!op) return consulta.interno.naoEncontrada(res, req.params.id);
		if (op.SITUACAO !== 'E') return res.status(409).json({ message: 'A ordem com o saldo é criada depois de encerrar a ordem de produção.' });
		const [p] = await consultar(dbProducao, `SELECT COALESCE(SUM(b.PRODUZIDO), 0) produzido FROM apontamento a
			JOIN apontamento_detalhe b ON b.LIG_ID_OPERACAO = a.COD_BARRAS
			WHERE a.PRODUCAO = :id AND a.PRIORIDADE = (SELECT MAX(x.PRIORIDADE) FROM apontamento x WHERE x.PRODUCAO = a.PRODUCAO)`, { id });
		const restante = Math.round((numero(op.QUANTIDADE) - numero(p.produzido)) * 100000) / 100000;
		if (!(numero(p.produzido) > 0) || !(restante > 0)) return res.status(422).json({ message: 'Esta ordem produziu a quantidade toda (ou não tem produção apontada): não há saldo para uma nova ordem.' });
		const marca = `Saldo da ordem de produção ${id}`;
		const [existe] = await consultar(dbProducao, 'SELECT CODIGO FROM producoes WHERE OBSERVACOES LIKE :marca LIMIT 1', { marca: `${marca}%` });
		if (existe) return res.status(409).json({ message: `A ordem ${existe.CODIGO} já foi criada com o saldo desta ordem.` });

		// Mesmo serviço da tela e do Gerador de OPs (services/ppcp/ordem_producao.js): roteiro, componentes e operações do
		// produto pela regra de sempre, na empresa da OP de origem (se liberada; senão, a do login), com a auditoria de inclusão
		const servico = require('../../services/ppcp/ordem_producao');
		let nova;
		try {
			nova = await servico.criarOrdem({
				produto: op.PRODUTO, quantidade: restante, filial: (await filiaisLiberada(req, op.FILIAL)) ? op.FILIAL : undefined,
				inicio: servico.formatarDataHora(new Date()), observacoes: `${marca} (${qtd(restante)} de ${qtd(op.QUANTIDADE)}).`,
			}, { req, origem: 'saldo', descricao: `saldo da OP ${id}`, extra: { origem: `OP ${id}` } });
		} catch (erroServico) {
			if (erroServico instanceof servico.ErroOrdem) return res.status(erroServico.status).json({ message: `Não foi possível criar a ordem com o saldo. ${erroServico.message}`, erros: erroServico.problemas });
			throw erroServico;
		}
		const codigo = Number(nova.codigo);
		res.json({ success: true, codigo, quantidade: restante, message: `Ordem de produção ${codigo} criada com o saldo de ${qtd(restante)} da ordem ${id}.` });
	} catch (erro) {
		console.error('Erro ao criar a ordem com o saldo:', erro);
		res.status(500).json({ message: 'Não foi possível criar a ordem com o saldo agora.' });
	}
};
