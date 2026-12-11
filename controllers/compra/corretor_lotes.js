const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const estoque = require('../../services/estoque/movimento');
const corretor = require('../../services/estoque/corretor_lotes');
const { ErroEstoque } = require('../../services/estoque/erro');
const movimentacao = require('./movimentacao_estoque');

/*
 * Compras > Estoque > Corretor de lotes/séries (desktop _Shared/forms_cadastro/u_cadastroCorretorLotesSeries.pas,
 * menu Compras > Corretor Lotes/Séries). Apuração em services/estoque/corretor_lotes.js; gravação pela rotina única
 * (services/estoque/movimento.js: corrigirSaldosLotes e vincularLotesMovimento). Decisões de 10/12/2026.
 *
 *   GET  /corretor_lotes/opcoes                     empresas e setores liberados, tipo do controle e limite (379.01)
 *   GET  /corretor_lotes/saldos?produto=&filial=&setor=   prévia: saldo de cada lote no setor × saldo pelos movimentos (379.01)
 *   POST /corretor_lotes/saldos                     corrige: { produto, filial, setor, linhas: [{ setor, lote_serie }], observacao }
 *                                                   (379.02); o saldo é apurado de novo na transação, só as linhas
 *                                                   escolhidas que ainda diferem são gravadas
 *   GET  /corretor_lotes/movimentos?produto=&filial=&setor=&data_inicial=&data_final=&ent_sai=&tipo=
 *                                                   movimentos E/S do produto sem lote/série ligado (379.01)
 *   POST /corretor_lotes/movimentos/:codigo         liga lotes ao movimento: { lotes: [{ lote_serie, quantidade }], observacao }
 *                                                   (379.02), aplicando no saldo do lote no setor (decisão 8a)
 *
 * Permissões do desktop (379 - Corretor de estoque, o mesmo item do corretor de estoque): .01 Acessar, .02 Efetuar
 * correção (o desktop não conferia), .03 Relatório (exportação da prévia, no front). Setores só das empresas liberadas
 * ao usuário (Liberação de filial). Cada correção grava a auditoria do produto (log_alteracao com a tabela
 * 'corretor_lotes' + log do desktop; Parâmetros > Log de usuário abre a tela pelo produto).
 */

// Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Estoque > 379 - Corretor de estoque
const PERMISSAO_CONSULTAR = '379.01';
const PERMISSAO_CORRIGIR = '379.02';
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Estoque &gt; 379 - Corretor de estoque';
const NOMES_PERMISSAO = { [PERMISSAO_CONSULTAR]: 'Acessar', [PERMISSAO_CORRIGIR]: 'Efetuar correção' };

const PRI = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements = {}) => principal.query(sql, { type: QueryTypes.SELECT, replacements });
const numero = (v) => Number(v) || 0;
const texto = (v) => String(v ?? '').trim();
const qtd = (v) => numero(v).toLocaleString('pt-BR', { maximumFractionDigits: 4 });

const TIPOS_MOVIMENTO = movimentacao.TIPOS;
const CONTROLES = { L: 'Por lote', S: 'Por série', A: 'Por lote e série' };

class ErroCorretor extends Error {
	constructor(status, message, extra = {}) {
		super(message);
		this.status = status;
		this.extra = extra;
	}
}

async function exigir(req, res, codigo, acao) {
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; ${codigo} - ${NOMES_PERMISSAO[codigo] || ''}</small>` });
	return false;
}

function responderErro(res, e, contexto) {
	if (e instanceof ErroCorretor) return res.status(e.status).json({ message: e.message, ...e.extra });
	if (e instanceof ErroEstoque) return res.status(e.status).json({ message: e.message, problemas: e.problemas });
	console.error(`[corretor_lotes] ${contexto}:`, e);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** Setores ativos e inativos das empresas liberadas ao usuário (o lote pode ter ficado em setor inativado). */
async function setoresLiberados(req) {
	const cond = await filiais.condicao(req, 's.FILIAL');
	return consultar(`SELECT s.CODIGO codigo, TRIM(s.NOME) nome, s.FILIAL filial, s.ATIVO ativo FROM ${PRI()}.setores s WHERE s.CODIGO > 0${cond} ORDER BY s.FILIAL, s.NOME`);
}

/** Setores do filtro (empresa e setor), dentro dos liberados; o setor escolhido de empresa não liberada responde 403. */
async function setoresDoFiltro(req, { filial, setor }) {
	const liberados = await setoresLiberados(req);
	const codigoSetor = numero(setor);
	if (codigoSetor) {
		const s = liberados.find((x) => numero(x.codigo) === codigoSetor);
		if (!s) {
			const [existe] = await consultar(`SELECT CODIGO, TRIM(NOME) NOME, FILIAL FROM ${PRI()}.setores WHERE CODIGO = :setor`, { setor: codigoSetor });
			if (!existe) throw new ErroCorretor(422, `O setor ${codigoSetor} não existe.`, { campos: ['setor'] });
			throw new ErroCorretor(403, `O setor ${codigoSetor} - ${existe.NOME} é da empresa ${existe.FILIAL}, que não está liberada para você em Colaboradores &gt; Liberação de filial.`);
		}
		return [codigoSetor];
	}
	const codigoFilial = numero(filial);
	const lista = liberados.filter((s) => !codigoFilial || numero(s.filial) === codigoFilial).map((s) => numero(s.codigo));
	if (!lista.length) throw new ErroCorretor(403, codigoFilial ? `A empresa ${codigoFilial} não está liberada para você em Colaboradores &gt; Liberação de filial.` : 'Nenhuma empresa está liberada para você em Colaboradores &gt; Liberação de filial.');
	return lista;
}

/** Produto obrigatório, que controla lote/série. */
async function produtoDoFiltro(valor) {
	const codigo = numero(valor);
	if (!codigo) throw new ErroCorretor(422, 'Escolha o produto.', { campos: ['produto'] });
	const p = await corretor.produtoDoCorretor(codigo);
	if (!p) throw new ErroCorretor(422, `O produto ${codigo} não existe.`, { campos: ['produto'] });
	if (!p.controla) throw new ErroCorretor(422, `O produto ${codigo} - ${p.descricao} não controla lote/série (Cadastro de produtos &gt; Estoque &gt; Controla lote/série).`, { campos: ['produto'] });
	return p;
}

const nomeLote = (l) => [l.lote && `lote ${l.lote}`, l.serie && `série ${l.serie}`].filter(Boolean).join(' / ') || `lote/série ${l.lote_serie}`;

module.exports.opcoes = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO_CONSULTAR, 'usar o corretor de lotes/séries')) return;
		const setores = await setoresLiberados(req);
		const codigos = [...new Set(setores.map((s) => numero(s.filial)))];
		const empresas = codigos.length ? await consultar(`SELECT FILIAL codigo, TRIM(NOME_REDUZ) nome FROM ${PRI()}.empresas WHERE FILIAL IN (:codigos) ORDER BY FILIAL`, { codigos }) : [];
		const controle = await corretor.tipoControle();
		res.json({
			empresas, setores, controle, controle_nome: CONTROLES[controle], limite: corretor.LIMITE,
			tipos: corretor.TIPOS_COM_LOTE.map((codigo) => ({ codigo, nome: TIPOS_MOVIMENTO[codigo] || codigo })),
		});
	} catch (e) {
		responderErro(res, e, 'consultar as opções do corretor de lotes/séries');
	}
};

module.exports.saldos = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO_CONSULTAR, 'usar o corretor de lotes/séries')) return;
		const produto = await produtoDoFiltro(req.query.produto);
		const setores = await setoresDoFiltro(req, req.query);
		const r = await corretor.apurar({ produto: produto.codigo, setores });
		res.json({ produto, ...r, limite: corretor.LIMITE });
	} catch (e) {
		responderErro(res, e, 'apurar os saldos dos lotes/séries');
	}
};

module.exports.corrigirSaldos = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO_CORRIGIR, 'efetuar a correção dos lotes/séries')) return;
		const corpo = req.body || {};
		const produto = await produtoDoFiltro(corpo.produto);
		const setores = await setoresDoFiltro(req, corpo);
		const escolhidas = new Set((Array.isArray(corpo.linhas) ? corpo.linhas : []).map((l) => `${numero(l.setor)}:${numero(l.lote_serie)}`));
		if (!escolhidas.size) throw new ErroCorretor(422, 'Marque os lotes/séries a corrigir.');
		if (escolhidas.size > corretor.LIMITE) throw new ErroCorretor(422, `Corrija até ${corretor.LIMITE.toLocaleString('pt-BR')} lotes/séries por vez.`);
		const observacao = texto(corpo.observacao).slice(0, 200);

		let corrigidos = [];
		let semMudanca = 0;
		let linhasApuradas = [];
		await principal.transaction(async (transaction) => {
			const apurado = await corretor.apurar({ produto: produto.codigo, setores, transaction });
			linhasApuradas = apurado.linhas;
			const aplicar = apurado.linhas.filter((l) => escolhidas.has(`${l.setor}:${l.lote_serie}`));
			const corrigir = aplicar.filter((l) => l.situacao === 'corrigir');
			semMudanca = escolhidas.size - corrigir.length;
			if (!corrigir.length) return;
			corrigidos = await estoque.corrigirSaldosLotes({
				produto: produto.codigo, linhas: corrigir.map((l) => ({ setor: l.setor, loteSerie: l.lote_serie, saldo: l.calculado })),
			}, { transaction, req, documento: { tipo: 'CORRETOR_LOTES', chave: produto.codigo }, observacao: observacao ? `corretor de lotes/séries: ${observacao}` : undefined });
		});
		if (!corrigidos.length) {
			return res.status(409).json({ message: 'Nenhum dos lotes/séries marcados tem diferença agora: o saldo mudou desde a prévia. Apure de novo.' });
		}

		const info = new Map(linhasApuradas.map((l) => [`${l.setor}:${l.lote_serie}`, l]));
		const rotulos = {};
		const antes = {};
		const depois = {};
		for (const c of corrigidos) {
			const l = info.get(`${c.setor}:${c.lote_serie}`) || { lote_serie: c.lote_serie };
			const campo = `s${c.setor}_l${c.lote_serie}`;
			rotulos[campo] = `${nomeLote(l)} no setor ${c.setor}${l.setor_nome ? ` - ${l.setor_nome}` : ''}`;
			antes[campo] = c.antes;
			depois[campo] = c.depois;
		}
		if (observacao) { rotulos.observacao = 'Observação'; depois.observacao = observacao; }
		await auditoria.registrar(req, {
			tabela: 'corretor_lotes', entidade: 'Corretor de lotes/séries', registroId: produto.codigo, acao: 'A', rotulos, antes, depois,
			descricao: `saldo de ${corrigidos.length} lote(s)/série(s) do produto ${produto.codigo} - ${produto.descricao} pelos movimentos`,
		});
		res.status(201).json({
			message: `${corrigidos.length} lote(s)/série(s) corrigido(s).${semMudanca > 0 ? ` ${semMudanca} já estava(m) certo(s) ou mudou(aram) desde a prévia e não foi(ram) alterado(s).` : ''}`,
			corrigidos, sem_mudanca: semMudanca,
		});
	} catch (e) {
		responderErro(res, e, 'corrigir os saldos dos lotes/séries');
	}
};

module.exports.movimentos = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO_CONSULTAR, 'usar o corretor de lotes/séries')) return;
		const produto = await produtoDoFiltro(req.query.produto);
		const setores = await setoresDoFiltro(req, req.query);
		const r = await corretor.movimentosSemLote({
			produto: produto.codigo, setores, dataInicial: req.query.data_inicial, dataFinal: req.query.data_final, entSai: req.query.ent_sai, tipo: req.query.tipo,
		});
		await movimentacao.documentos(r.data);
		res.json({
			produto, total: r.total, limite: corretor.LIMITE,
			data: r.data.map((m) => ({ ...m, tipo_nome: TIPOS_MOVIMENTO[m.tipo] || m.tipo, documento: m.documento ? m.documento.texto : '', participante: m.participante || '' })),
		});
	} catch (e) {
		responderErro(res, e, 'consultar os movimentos sem lote/série');
	}
};

module.exports.vincular = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO_CORRIGIR, 'efetuar a correção dos lotes/séries')) return;
		const codigo = numero(req.params.codigo);
		const [m] = await consultar(`SELECT CODIGO, PRODUTO, SETOR, TIPO, ENT_SAI FROM ${PRI()}.mvto_produtos WHERE CODIGO = :codigo`, { codigo });
		if (!m) throw new ErroCorretor(404, `O movimento ${codigo} não existe mais.`);
		const produto = await produtoDoFiltro(m.PRODUTO);
		await setoresDoFiltro(req, { setor: m.SETOR });
		const corpo = req.body || {};
		const lotes = (Array.isArray(corpo.lotes) ? corpo.lotes : []).map((l) => ({ loteSerie: numero(l.lote_serie ?? l.loteSerie), quantidade: numero(l.quantidade) }));
		const observacao = texto(corpo.observacao).slice(0, 200);

		const r = await principal.transaction((transaction) => estoque.vincularLotesMovimento({ codigoMvto: codigo, lotes }, {
			transaction, req, observacao: observacao ? `corretor de lotes/séries: ${observacao}` : undefined,
		}));

		const ids = r.lotes.map((l) => l.lote_serie);
		const nomes = ids.length ? await consultar(`SELECT CODIGO lote_serie, TRIM(LOTE) lote, TRIM(SERIE) serie FROM ${bancoEmpresa.banco('publico')}.lotes_series WHERE CODIGO IN (:ids)`, { ids }) : [];
		const nome = new Map(nomes.map((n) => [numero(n.lote_serie), n]));
		const descricaoLotes = r.lotes.map((l) => `${nomeLote(nome.get(l.lote_serie) || { lote_serie: l.lote_serie })}: ${qtd(l.quantidade)}`).join('; ');
		await auditoria.registrar(req, {
			tabela: 'corretor_lotes', entidade: 'Corretor de lotes/séries', registroId: produto.codigo, acao: 'A',
			rotulos: { movimento: 'Movimento que estava sem lote/série', lotes: 'Lotes/séries ligados', observacao: 'Observação' },
			antes: { movimento: '', lotes: '' },
			depois: { movimento: `${codigo} (${TIPOS_MOVIMENTO[r.tipo] || r.tipo}, ${r.ent_sai === 'E' ? 'entrada' : 'saída'} de ${qtd(r.quantidade)} no setor ${r.setor})`, lotes: descricaoLotes, ...(observacao ? { observacao } : {}) },
			descricao: `lote/série ligado ao movimento ${codigo} do produto ${produto.codigo} - ${produto.descricao}`,
		});
		res.status(201).json({ message: `Lote/série ligado ao movimento ${codigo} e saldo do lote no setor ${r.setor} ajustado.`, ...r });
	} catch (e) {
		responderErro(res, e, 'ligar o lote/série ao movimento');
	}
};
