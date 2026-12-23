const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const publico = require('../../databases/sq_publico');
const xlog = require('../../databases/sq_xlog');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const bancoEmpresa = require('../../utils/banco_empresa');
const precos = require('../../services/precos');
const cadastro = require('./tabela_preco_cadastro');
const reajuste = require('./reajuste_precos');

/*
 * Tabelas de preços > Mais ações (TabPrecos.pas do desktop): copiar os preços para outra tabela, atualizar uma tabela
 * pela base dela e atualizar as dependentes. Sempre com prévia; a gravação refaz a conta (services/precos/recalculo_tabelas.js).
 *
 *   POST /tabela_preco_cadastro/:id/recalculo/previa   o que muda (paginado), com os totais por tabela
 *   POST /tabela_preco_cadastro/:id/recalculo          grava: até 1.000 produtos na hora, tudo ou nada; acima, segundo plano
 *
 * Corpo: { acao: 'copiar' | 'base' | 'dependentes', destino, descontos, niveis (copiar), tabelas: [códigos] (dependentes) }
 * Permissões: 024.03 (alterar a tabela) e 009.22 (preços do produto), só com as tabelas liberadas ao usuário.
 */

const { carregar, paraLog, LOG, pk } = cadastro._interno;
const { recalculoTabelas } = precos;
const PERMISSAO_PRECOS = '009.22';
const ACOES = ['copiar', 'base', 'dependentes'];
const limiteNaHora = () => Number(process.env.PRECOS_LIMITE_NA_HORA) || reajuste.LIMITE_NA_HORA;
// Nome completo: a transação da gravação é da conexão do banco principal
const PUBLICO = () => `${bancoEmpresa.prefixo()}_publico`;
const consultar = (sql, replacements = {}, transaction = null) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const pct = (v) => `${Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 })}%`;
const inteiro = (v) => Number(v || 0).toLocaleString('pt-BR');
const dataBr = (d) => (d ? String(d).split('-').reverse().join('/') : '');

class ErroPedido extends Error {
	constructor(status, mensagem) { super(mensagem); this.status = status; }
}

async function exigir(req, res) {
	const [alterar, mudarPrecos] = await Promise.all([cadastro.PERMISSOES.alterar[0], PERMISSAO_PRECOS].map((p) => helper.verificarPermissao(p, req.userId)));
	if (!alterar) {
		res.status(403).json({ message: cadastro.mensagemPermissao('alterar tabelas de preços', cadastro.PERMISSOES.alterar) });
		return false;
	}
	if (!mudarPrecos) {
		reajuste._interno.negar(res, 'alterar preços e promoções de produtos', reajuste._interno.CAMINHO_009(PERMISSAO_PRECOS, 'Preços/promoções do produto'));
		return false;
	}
	return true;
}

/** Confere o pedido e devolve as tabelas envolvidas. Lança ErroPedido (404/422). */
async function lerPedido(req) {
	const corpo = req.body || {};
	const codigo = pk(req.params.id);
	const tabela = codigo ? await carregar(req, codigo) : null;
	if (!tabela) throw new ErroPedido(404, 'Tabela de preços não encontrada.');
	const acao = String(corpo.acao || '');
	if (!ACOES.includes(acao)) throw new ErroPedido(422, 'Informe a ação: copiar, base ou dependentes.');
	const p = { acao, codigo, tabela, avisos: [] };

	if (acao === 'copiar') {
		p.destino = pk(corpo.destino);
		if (!p.destino) throw new ErroPedido(422, 'Escolha a tabela que vai receber os preços.');
		if (p.destino === codigo) throw new ErroPedido(422, 'Escolha uma tabela diferente da tabela de origem.');
		p.tabelaDestino = await carregar(req, p.destino);
		if (!p.tabelaDestino) throw new ErroPedido(404, 'Tabela de destino não encontrada.');
		if (Number(p.tabelaDestino.tabela_base_id)) {
			throw new ErroPedido(422, `"${p.tabelaDestino.descricao}" depende da tabela "${p.tabelaDestino.tabela_base}": os preços dela vêm da base e a cópia seria desfeita na próxima atualização. Retire a tabela base antes de copiar.`);
		}
		p.descontos = corpo.descontos !== false;
		p.niveis = corpo.niveis !== false && tabela.niveis.length > 0;
		p.niveisMudam = p.niveis && paraLog(tabela).niveis !== paraLog(p.tabelaDestino).niveis;
		p.dependentesDestino = p.tabelaDestino.dependentes_lista;
		return p;
	}

	if (acao === 'base') {
		if (!Number(tabela.tabela_base_id)) throw new ErroPedido(422, 'Esta tabela não tem tabela base: não há de onde atualizar os preços.');
		p.tabelas = await recalculoTabelas.lerTabelas(codigo);
	} else {
		if (!tabela.dependentes_lista.length) throw new ErroPedido(422, 'Nenhuma tabela depende desta.');
		const visiveis = (await consultar(`SELECT t.CODIGO codigo FROM tab_precos t WHERE t.TABELA_BASE_ID = :codigo${cadastro.condicaoVisivel(req)}`, { codigo })).map((x) => Number(x.codigo));
		const fora = tabela.dependentes_lista.length - visiveis.length;
		if (fora) p.avisos.push(`${fora} tabela(s) dependente(s) não liberada(s) para você fica(m) de fora.`);
		const escolhidas = Array.isArray(corpo.tabelas) ? corpo.tabelas.map(pk) : visiveis;
		if (escolhidas.some((c) => !visiveis.includes(c))) throw new ErroPedido(422, 'Uma das tabelas escolhidas não depende desta ou não está liberada para você.');
		if (!escolhidas.length) throw new ErroPedido(422, visiveis.length ? 'Escolha ao menos uma tabela dependente.' : 'As tabelas que dependem desta não estão liberadas para você.');
		p.tabelas = await recalculoTabelas.lerTabelas(escolhidas);
	}
	return p;
}

const rotuloReajuste = (t) => (String(t.TIPO_REAJUSTE) === 'VALOR' ? `${Number(t.VALOR_REAJUSTE) < 0 ? '-' : '+'} R$ ${brl(Math.abs(t.VALOR_REAJUSTE))}` : `${Number(t.PERCENTUAL_REAJUSTE) < 0 ? '' : '+'}${pct(t.PERCENTUAL_REAJUSTE)}`);

/** Prévia completa: as linhas que mudam e o resumo de cada tabela que recebe preços. */
async function montar(p) {
	const partes = p.acao === 'copiar'
		? [{ codigo: p.destino, descricao: p.tabelaDestino.descricao, ativo: p.tabelaDestino.ativo, r: await recalculoTabelas.previaCopia(p.codigo, p.destino, { descontos: p.descontos }) }]
		: await p.tabelas.reduce(async (antes, t) => [...await antes, {
			codigo: Number(t.TABELA), descricao: t.TAB_DESCRICAO, ativo: t.ATIVO, reajuste: rotuloReajuste(t), ajusta_lucro: t.AJUSTE_CUSTO === 'L',
			r: await recalculoTabelas.previaDependente(t),
		}], Promise.resolve([]));
	const linhas = partes.flatMap((x) => x.r.linhas);
	return {
		linhas,
		produtos: [...new Set(linhas.map((l) => l.produto))],
		impedidos: linhas.filter((l) => l.situacao === 'impedido'),
		tabelas: partes.map(({ r, codigo, ...x }) => ({
			...x, codigo: helper.verificarCodificarPk(codigo), produtos: r.total, sem_preco: r.sem_preco, iguais: r.iguais, mudam: r.linhas.length,
			novos: r.linhas.filter((l) => l.situacao === 'novo').length,
			aumentam: r.linhas.filter((l) => l.situacao === 'altera' && l.depois.preco > l.antes.preco + 1e-7).length,
			diminuem: r.linhas.filter((l) => l.situacao === 'altera' && l.depois.preco < l.antes.preco - 1e-7).length,
			mesmo_preco: r.linhas.filter((l) => l.situacao === 'altera' && l.so_margem).length,
		})),
	};
}

const FILTROS = {
	aumentam: (l) => l.situacao === 'altera' && l.depois.preco > l.antes.preco + 1e-7,
	diminuem: (l) => l.situacao === 'altera' && l.depois.preco < l.antes.preco - 1e-7,
	novos: (l) => l.situacao === 'novo',
	mesmo_preco: (l) => l.situacao === 'altera' && l.so_margem,
	impedidos: (l) => l.situacao === 'impedido',
};

const paraTela = (l) => ({
	...l, produto: helper.verificarCodificarPk(l.produto), tabela: helper.verificarCodificarPk(l.tabela),
	diferenca: l.depois.preco - l.antes.preco, variacao: l.antes.preco > 0 ? ((l.depois.preco - l.antes.preco) / l.antes.preco) * 100 : null,
});

function responderErro(res, erro, contexto, mensagem) {
	if (erro instanceof ErroPedido) return res.status(erro.status).json({ message: erro.message });
	console.error(contexto, erro);
	return res.headersSent ? undefined : res.status(500).json({ message: mensagem });
}

/** POST /tabela_preco_cadastro/:id/recalculo/previa */
module.exports.previa = async function (req, res) {
	if (!await exigir(req, res)) return;
	try {
		const p = await lerPedido(req);
		const m = await montar(p);
		const corpo = req.body || {};
		let lista = m.linhas;
		if (FILTROS[corpo.filtro]) lista = lista.filter(FILTROS[corpo.filtro]);
		const texto = String(corpo.localizar || '').trim().toLowerCase();
		if (texto) lista = lista.filter((l) => l.descricao.toLowerCase().includes(texto) || l.referencia.toLowerCase().includes(texto) || String(helper.verificarCodificarPk(l.produto)) === texto);
		const limite = Math.min(200, Math.max(1, parseInt(corpo.limit, 10) || 50));
		const offset = Math.max(0, parseInt(corpo.offset, 10) || 0);
		res.json({
			total: lista.length, data: lista.slice(offset, offset + limite).map(paraTela),
			resumo: {
				produtos: m.produtos.length, linhas: m.linhas.length, impedidos: m.impedidos.length, tabelas: m.tabelas,
				limite_na_hora: limiteNaHora(), segundo_plano: m.produtos.length > limiteNaHora(), avisos: p.avisos,
				niveis: p.acao === 'copiar' ? { origem: p.tabela.niveis.length, mudam: !!p.niveisMudam } : undefined,
				dependentes_destino: p.dependentesDestino ? p.dependentesDestino.map((d) => d.descricao) : undefined,
			},
		});
	} catch (erro) {
		responderErro(res, erro, 'Tabelas de preços (prévia do recálculo):', 'Erro ao montar a prévia.');
	}
};

/** Troca os níveis (LBV padrão) do destino pelos da origem. */
async function copiarNiveis(origem, destino, transaction) {
	await publico.query(`DELETE FROM ${PUBLICO()}.tab_precos_niveis WHERE TAB_PRECO = :destino`, { replacements: { destino }, transaction });
	await publico.query(`INSERT INTO ${PUBLICO()}.tab_precos_niveis (DESCRICAO, TAB_PRECO, DATA_CADASTRO, LBV_PADRAO, NIVEL) SELECT DESCRICAO, :destino, CURRENT_DATE, LBV_PADRAO, NIVEL
		FROM ${PUBLICO()}.tab_precos_niveis WHERE TAB_PRECO = :origem`, { replacements: { origem, destino }, transaction });
}

/** Grava um lote de produtos e devolve as entradas da auditoria deles (só os que mudaram). */
async function processar(p, produtos, opcoes) {
	const montarLog = (produto, descricao, motivo, campos) => {
		const antes = {};
		const depois = {};
		const rotulos = {};
		campos.filter(([, , a, d]) => a !== d).forEach(([campo, rotulo, a, d]) => { rotulos[campo] = rotulo; antes[campo] = a; depois[campo] = d; });
		return { tabela: 'cad_prod', entidade: 'Produto', registroId: produto, acao: 'A', antes, depois, rotulos, descricao: `${descricao} - ${motivo}` };
	};
	if (p.acao === 'copiar') {
		const nome = p.tabelaDestino.descricao;
		const linhas = await recalculoTabelas.copiarProdutos(produtos, p.codigo, p.destino, { ...opcoes, descontos: p.descontos });
		return linhas.map((l) => montarLog(l.produto, l.descricao, `preços copiados da tabela ${p.tabela.descricao} para ${nome}`, [
			[`preco_${p.destino}`, `Preço - ${nome}`, brl(l.preco_d), brl(l.preco_o)],
			[`lbv_${p.destino}`, `LBV - ${nome}`, pct(l.lbv_d), pct(l.lbv_o)],
			[`promocao_${p.destino}`, `Promoção - ${nome}`, brl(l.promocao_d), brl(l.promocao_o)],
			[`validade_${p.destino}`, `Validade da promoção - ${nome}`, dataBr(l.validade_d), dataBr(l.validade_o)],
			...(l.muda.some((m) => ['margem', 'desconto', 'outros'].includes(m)) ? [[`copia_${p.destino}`, `Margens, descontos e outros dados - ${nome}`, '', `copiados de ${p.tabela.descricao}`]] : []),
		]));
	}
	const motivo = `preços atualizados pela tabela base ${p.acao === 'base' ? p.tabela.tabela_base : p.tabela.descricao}`;
	const gravados = await recalculoTabelas.atualizarProdutos(produtos, p.tabelas, opcoes);
	return gravados.map((g) => montarLog(g.produto, g.descricao, motivo, g.novas.flatMap((n) => [
		[`preco_${n.tabela}`, `Preço - ${n.descricao}`, brl(n.antes.preco), brl(n.depois.preco)],
		[`lbv_${n.tabela}`, `LBV - ${n.descricao}`, pct(n.antes.lbv), pct(n.depois.lbv)],
	])));
}

const LOTE = 100;
const emLotes = (lista) => Array.from({ length: Math.ceil(lista.length / LOTE) }, (_, i) => lista.slice(i * LOTE, (i + 1) * LOTE));

/** Registro no histórico das tabelas que receberam os preços (e os níveis copiados) e fila das integrações. */
async function concluir(req, p, quantidade) {
	const alvos = p.acao === 'copiar' ? [p.destino] : p.tabelas.map((t) => Number(t.TABELA));
	const origem = p.acao === 'base' ? p.tabela.tabela_base : p.tabela.descricao;
	const texto = `${inteiro(quantidade)} produto(s) ${p.acao === 'copiar' ? `copiado(s) de ${origem}` : `atualizado(s) pela tabela base ${origem}`}`;
	for (const codigo of alvos) {
		const atual = await carregar(null, codigo);
		if (!atual) continue;
		const antes = p.acao === 'copiar' ? paraLog(p.tabelaDestino) : {};
		const depois = p.acao === 'copiar' ? paraLog(atual) : {};
		await auditoria.registrar(req, {
			...LOG, rotulos: { ...LOG.rotulos, precos: 'Preços dos produtos' }, registroId: codigo, acao: 'A',
			antes: { ...antes, precos: '' }, depois: { ...depois, precos: quantidade ? texto : '' }, descricao: atual.descricao,
		});
		await require('../../services/integracao/mercos/enfileirar').aoGravar('TABELA_PRECO', codigo);
	}
}

async function concluirNotificacao(id, situacao, titulo, mensagem) {
	await xlog.query('UPDATE avisoslog SET SITUACAO = :situacao, TITULO = :titulo, HISTORICO = :mensagem, VISUALIZADO_USUARIO = \'N\', USUARIO_ALERTADO = \'N\' WHERE ID = :id',
		{ replacements: { id, situacao, titulo: notificacao.texto(titulo, 150), mensagem: notificacao.texto(mensagem, 5000) } }).catch((e) => console.error('Tabelas de preços (notificação):', e));
}

const FRASES = {
	copiar: (p) => [`Cópia de preços de ${p.tabela.descricao} para ${p.tabelaDestino.descricao}`, `na tabela ${p.tabelaDestino.descricao}`],
	base: (p) => [`Atualização de ${p.tabela.descricao} pela tabela base`, `na tabela ${p.tabela.descricao}`],
	dependentes: (p) => [`Atualização das tabelas que dependem de ${p.tabela.descricao}`, `em ${p.tabelas.map((t) => t.TAB_DESCRICAO).join(', ')}`],
};

/** POST /tabela_preco_cadastro/:id/recalculo */
module.exports.gravar = async function (req, res) {
	if (!await exigir(req, res)) return;
	try {
		const p = await lerPedido(req);
		const m = await montar(p);
		if (m.impedidos.length) {
			const lista = m.impedidos.slice(0, 20).map((l) => `${helper.verificarCodificarPk(l.produto)} - ${l.descricao}`);
			return res.status(422).json({ message: `O preço ficaria zerado ou negativo em ${m.impedidos.length} produto(s): ${lista.join('; ')}. Revise o reajuste sobre a base.`, erros: lista });
		}
		if (!m.produtos.length && !p.niveisMudam) return res.status(422).json({ message: 'Os preços já estão iguais: não há o que gravar.' });

		const usuario = Number(req.userId) || 0;
		const [titulo, onde] = FRASES[p.acao](p);
		const dependentes = p.dependentesDestino ? p.dependentesDestino.map((d) => d.descricao) : [];

		if (m.produtos.length <= limiteNaHora()) {
			const logs = await db_principal.transaction(async (transaction) => {
				const lista = [];
				for (const lote of emLotes(m.produtos)) lista.push(...await processar(p, lote, { transaction, usuario }));
				if (p.niveisMudam) await copiarNiveis(p.codigo, p.destino, transaction);
				return lista;
			});
			await auditoria.registrarLote(req, logs);
			await concluir(req, p, logs.length);
			const niveis = p.niveisMudam ? ' Os níveis foram copiados.' : '';
			return res.json({ message: `${inteiro(logs.length)} produto(s) atualizado(s) ${onde}.${niveis}`, segundo_plano: false, processados: logs.length, dependentes_destino: dependentes });
		}

		const id = await notificacao.criar(usuario, { tipo: 'PROCESSAMENTO', titulo, situacao: 'P', link: 'purchase/price_tables', mensagem: `Em processamento: ${inteiro(m.produtos.length)} produtos ${onde}.` });
		res.status(202).json({
			message: `São ${inteiro(m.produtos.length)} produtos: a gravação foi para segundo plano. O sino avisa quando terminar.`, segundo_plano: true, notificacao: id, processados: 0, dependentes_destino: dependentes,
		});
		setImmediate(async () => {
			let ok = 0;
			const falhas = [];
			const gravarLote = async (lote) => {
				const logs = await db_principal.transaction((transaction) => processar(p, lote, { transaction, usuario }));
				ok += logs.length;
				await auditoria.registrarLote(req, logs);
			};
			try {
				if (p.niveisMudam) await db_principal.transaction((transaction) => copiarNiveis(p.codigo, p.destino, transaction));
				for (const lote of emLotes(m.produtos)) {
					try {
						await gravarLote(lote);
					} catch (erro) {
						// O lote foi desfeito: produto a produto, só o que falha fica de fora
						for (const produto of lote) {
							try { await gravarLote([produto]); } catch (e) { falhas.push(`${helper.verificarCodificarPk(produto)}: ${String((e && e.message) || e).slice(0, 120)}`); }
						}
					}
				}
				await concluir(req, p, ok);
			} catch (erro) {
				console.error('Tabelas de preços (segundo plano):', erro);
				falhas.push(String((erro && erro.message) || erro).slice(0, 120));
			}
			await concluirNotificacao(id, falhas.length && !ok ? 'E' : 'C', `${titulo}: ${falhas.length ? 'concluída com falhas' : 'concluída'}`,
				`${inteiro(ok)} produto(s) atualizado(s) ${onde}.${falhas.length ? ` Não processados (${falhas.length}): ${falhas.slice(0, 30).join('; ')}` : ''}`);
		});
	} catch (erro) {
		responderErro(res, erro, 'Tabelas de preços (recálculo):', 'Erro ao gravar os preços. Nada foi alterado.');
	}
};
