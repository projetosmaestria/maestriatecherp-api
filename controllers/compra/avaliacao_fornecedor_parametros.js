const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const config = require('../../services/compras/avaliacao_fornecedor/config');

/*
 * Compras > Parametrização da avaliação de fornecedores (1031). Decisões 1, 2 e 9 de 13/11/2026.
 *   GET /avaliacao_fornecedor_parametros              tudo (1031.01): categorias (pesos, grupos, documentos obrigatórios,
 *                                                     se aceita fornecedor não homologado), faixas, classes, documentos,
 *                                                     grupos de produto e de serviço, e os parâmetros do sistema (só leitura)
 *   PUT /avaliacao_fornecedor_parametros/categorias   lista completa das categorias (1031.02)
 *   PUT /avaliacao_fornecedor_parametros/faixas       faixas de cada indicador, penalidades e classes (1031.02)
 *   PUT /avaliacao_fornecedor_parametros/documentos   documentos da homologação (1031.02)
 * Validação com 422 e a lista dos problemas; categoria ou documento em uso não é excluído (409: inative).
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Compra &gt; 1031 - Parametrização da avaliação de fornecedores';
const PERM = { consultar: ['1031.01', 'Consultar', 'consultar a parametrização da avaliação de fornecedores'], alterar: ['1031.02', 'Alterar', 'alterar a parametrização da avaliação de fornecedores'] };
async function exigir(req, res, [codigo, nome, acao]) {
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${nome} (${codigo})</small>` });
	return false;
}

const PRI = () => `${bancoEmpresa.prefixo()}_principal`;
const PUB = () => `${bancoEmpresa.prefixo()}_publico`;
const consultar = (sql, replacements = {}, transaction = null) => principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => principal.query(sql, { replacements, transaction });
const texto = (v) => String(v ?? '').replace(/\0/g, '').trim();
const numero = (v) => {
	const x = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(',', '.'));
	return Number.isFinite(x) ? x : NaN;
};
const sn = (v, padrao = 'N') => (v === true || v === 'S' || v === 's' || v === 1 || v === '1' ? 'S' : (v === false || v === 'N' || v === 'n' || v === 0 || v === '0' ? 'N' : padrao));
const CRITERIOS = { qualidade: 'Qualidade', prazo: 'Prazo / OTIF', preco: 'Preço', atendimento: 'Atendimento', conformidade: 'Conformidade' };
const INDICADORES = {
	otd: 'Entregas no prazo (OTD %)', otif: 'No prazo e completas (OTIF %)', aceitacao: 'Aceitação (% sem rejeição)',
	divergencia: 'Notas sem divergência com o pedido (%)', preco: 'Preço pago em % da referência',
};
const PENALIDADES = { AVARIA: 'Avaria na conferência', RECLAMACAO: 'Reclamação', LEVE: 'Não conformidade leve', MEDIA: 'Não conformidade média', GRAVE: 'Não conformidade grave' };

class ErroParam extends Error {
	constructor(status, message, problemas = []) { super(message); this.status = status; this.problemas = problemas; }
}
function responderErro(res, e, contexto) {
	if (e instanceof ErroParam) return res.status(e.status).json({ message: e.message, problemas: e.problemas });
	console.error(`[avaliacao_fornecedor_parametros] ${contexto}:`, e);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

module.exports.show = async function (req, res) {
	try {
		if (!await exigir(req, res, PERM.consultar)) return;
		const [param, par, gruposP, gruposS] = await Promise.all([
			config.parametrizacao(), config.parametros(),
			consultar(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${PUB()}.cad_pgru ORDER BY NOME`).catch(() => []),
			consultar(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${PUB()}.cad_sgru ORDER BY NOME`).catch(() => []),
		]);
		res.json({
			...param,
			indicadores: INDICADORES, criterios: CRITERIOS, penalidades: PENALIDADES,
			grupos_produto: gruposP, grupos_servico: gruposS,
			parametros: par,
			pode_alterar: await helper.verificarPermissao(PERM.alterar[0], req.userId),
		});
	} catch (e) {
		responderErro(res, e, 'consultar a parametrização da avaliação de fornecedores');
	}
};

/** Confere a lista de categorias enviada (sem banco). Devolve os problemas. */
function conferirCategorias(lista) {
	const problemas = [];
	const nomes = new Set();
	const grupos = new Map();
	lista.forEach((c, i) => {
		const rot = `Categoria ${i + 1}${c.nome ? ` (${c.nome})` : ''}`;
		if (!c.nome) problemas.push(`${rot}: informe o nome.`);
		else if (nomes.has(c.nome.toLowerCase())) problemas.push(`${rot}: já existe outra categoria com esse nome.`);
		nomes.add(String(c.nome).toLowerCase());
		const pesos = Object.keys(CRITERIOS).map((k) => c.pesos[k]);
		if (pesos.some((p) => !Number.isFinite(p) || p < 0 || p > 100)) problemas.push(`${rot}: cada peso deve ficar entre 0 e 100.`);
		else if (Math.abs(pesos.reduce((s, p) => s + p, 0) - 100) > 0.001) problemas.push(`${rot}: a soma dos pesos deve ser 100 (está ${Math.round(pesos.reduce((s, p) => s + p, 0) * 100) / 100}).`);
		for (const [tipo, lista2] of [['P', c.grupos_produto], ['S', c.grupos_servico]]) {
			for (const g of lista2) {
				const k = `${tipo}:${g}`;
				if (grupos.has(k)) problemas.push(`O grupo de ${tipo === 'P' ? 'produto' : 'serviço'} ${g} está em duas categorias (${grupos.get(k)} e ${c.nome}).`);
				grupos.set(k, c.nome);
			}
		}
	});
	const padroes = lista.filter((c) => c.ativo === 'S' && c.padrao === 'S');
	if (lista.some((c) => c.ativo === 'S') && padroes.length !== 1) problemas.push('Marque uma (e só uma) categoria ativa como padrão: ela recebe os itens cujo grupo não está ligado a nenhuma categoria.');
	return problemas;
}

const normalizarCategoria = (c = {}, i = 0) => ({
	id: parseInt(c.id, 10) || 0,
	nome: texto(c.nome).slice(0, 60),
	pesos: Object.fromEntries(Object.keys(CRITERIOS).map((k) => [k, numero((c.pesos || {})[k] ?? c[`peso_${k}`])])),
	permite_sem_homologacao: sn(c.permite_sem_homologacao, 'S'),
	padrao: sn(c.padrao),
	ativo: sn(c.ativo, 'S'),
	ordem: parseInt(c.ordem, 10) || i + 1,
	grupos_produto: [...new Set((c.grupos_produto || []).map((g) => parseInt(g, 10)).filter((g) => g > 0))],
	grupos_servico: [...new Set((c.grupos_servico || []).map((g) => parseInt(g, 10)).filter((g) => g > 0))],
	documentos: [...new Set((c.documentos || []).map((g) => parseInt(g, 10)).filter((g) => g > 0))],
});

const resumoCategorias = (lista) => Object.fromEntries(lista.map((c) => [c.nome,
	`${c.ativo === 'S' ? '' : '(inativa) '}${Object.keys(CRITERIOS).map((k) => `${CRITERIOS[k]} ${c.pesos[k]}%`).join(', ')}${c.padrao === 'S' ? '; padrão' : ''}${c.permite_sem_homologacao === 'S' ? '' : '; exige homologação'}; grupos ${[...c.grupos_produto, ...c.grupos_servico.map((g) => `S${g}`)].join(', ') || 'nenhum'}; documentos ${c.documentos.join(', ') || 'nenhum'}`]));

module.exports.gravarCategorias = async function (req, res) {
	try {
		if (!await exigir(req, res, PERM.alterar)) return;
		const lista = (Array.isArray(req.body && req.body.categorias) ? req.body.categorias : []).map(normalizarCategoria);
		const problemas = conferirCategorias(lista);
		if (problemas.length) throw new ErroParam(422, problemas.join(' '), problemas);
		let antes = null;
		await principal.transaction(async (t) => {
			const atual = await config.parametrizacao(t);
			antes = atual.categorias;
			const ids = lista.map((c) => c.id).filter(Boolean);
			const removidas = atual.categorias.filter((c) => !ids.includes(c.id));
			if (removidas.length) {
				const emUso = await consultar(`SELECT CATEGORIA_ID id, COUNT(*) qtd FROM ${PRI()}.fornecedor_avaliacao_item WHERE CATEGORIA_ID IN (:ids) GROUP BY CATEGORIA_ID`, { ids: removidas.map((c) => c.id) }, t);
				if (emUso.length) {
					const nomes = emUso.map((u) => `${(removidas.find((c) => c.id === Number(u.id)) || {}).nome} (${u.qtd} recebimento(s))`);
					throw new ErroParam(409, `Categoria com recebimentos avaliados não pode ser excluída: ${nomes.join(', ')}. Inative-a em vez de excluir.`, nomes);
				}
				await executar(`DELETE FROM ${PRI()}.fornecedor_avaliacao_categoria WHERE ID IN (:ids)`, { ids: removidas.map((c) => c.id) }, t);
				await executar(`DELETE FROM ${PRI()}.fornecedor_avaliacao_categoria_grupo WHERE CATEGORIA_ID IN (:ids)`, { ids: removidas.map((c) => c.id) }, t);
				await executar(`DELETE FROM ${PRI()}.fornecedor_avaliacao_documento_categoria WHERE CATEGORIA_ID IN (:ids)`, { ids: removidas.map((c) => c.id) }, t);
			}
			for (const c of lista) {
				const v = {
					id: c.id, nome: c.nome, q: c.pesos.qualidade, p: c.pesos.prazo, r: c.pesos.preco, a: c.pesos.atendimento, f: c.pesos.conformidade,
					h: c.permite_sem_homologacao, d: c.padrao, t: c.ativo, o: c.ordem,
				};
				if (c.id && atual.categorias.some((x) => x.id === c.id)) {
					await executar(`UPDATE ${PRI()}.fornecedor_avaliacao_categoria SET NOME = :nome, PESO_QUALIDADE = :q, PESO_PRAZO = :p, PESO_PRECO = :r,
						PESO_ATENDIMENTO = :a, PESO_CONFORMIDADE = :f, PERMITE_SEM_HOMOLOGACAO = :h, PADRAO = :d, ATIVO = :t, ORDEM = :o, DATA_ALTERACAO = NOW()
						WHERE ID = :id`, v, t);
				} else {
					const [id] = await principal.query(`INSERT INTO ${PRI()}.fornecedor_avaliacao_categoria
						(NOME, PESO_QUALIDADE, PESO_PRAZO, PESO_PRECO, PESO_ATENDIMENTO, PESO_CONFORMIDADE, PERMITE_SEM_HOMOLOGACAO, PADRAO, ATIVO, ORDEM, DATA_CADASTRO)
						VALUES (:nome, :q, :p, :r, :a, :f, :h, :d, :t, :o, NOW())`, { replacements: v, type: QueryTypes.INSERT, transaction: t });
					c.id = Number(id);
				}
				await executar(`DELETE FROM ${PRI()}.fornecedor_avaliacao_categoria_grupo WHERE CATEGORIA_ID = :id`, { id: c.id }, t);
				for (const [tipo, grupos] of [['P', c.grupos_produto], ['S', c.grupos_servico]]) {
					for (const g of grupos) {
						// O grupo sai de outra categoria (a lista enviada é a fonte da verdade)
						await executar(`DELETE FROM ${PRI()}.fornecedor_avaliacao_categoria_grupo WHERE TIPO = :tipo AND GRUPO = :g`, { tipo, g }, t);
						await executar(`INSERT INTO ${PRI()}.fornecedor_avaliacao_categoria_grupo (CATEGORIA_ID, TIPO, GRUPO) VALUES (:id, :tipo, :g)`, { id: c.id, tipo, g }, t);
					}
				}
				await executar(`DELETE FROM ${PRI()}.fornecedor_avaliacao_documento_categoria WHERE CATEGORIA_ID = :id`, { id: c.id }, t);
				for (const d of c.documentos) {
					await executar(`INSERT IGNORE INTO ${PRI()}.fornecedor_avaliacao_documento_categoria (DOCUMENTO_ID, CATEGORIA_ID)
						SELECT ID, :id FROM ${PRI()}.fornecedor_avaliacao_documento WHERE ID = :d`, { id: c.id, d }, t);
				}
			}
		});
		await auditoria.registrar(req, {
			tabela: 'fornecedor_avaliacao_categoria', entidade: 'Categorias da avaliação de fornecedores', registroId: 0, acao: 'A',
			antes: resumoCategorias(antes || []), depois: resumoCategorias(lista),
		}).catch((e) => console.error('[avaliacao_fornecedor_parametros] auditoria:', e.message));
		res.json({ ...(await config.parametrizacao()), message: 'Categorias gravadas. A nota é recalculada na próxima rotina (ou em Recalcular).' });
	} catch (e) {
		responderErro(res, e, 'gravar as categorias');
	}
};

/** Confere as faixas enviadas (sem banco). faixas: { indicador: [{ limite, nota, rotulo }] }. */
function conferirFaixas(faixas) {
	const problemas = [];
	for (const [ind, rot] of Object.entries(INDICADORES)) {
		const l = faixas[ind] || [];
		if (!l.length) { problemas.push(`${rot}: informe ao menos uma faixa.`); continue; }
		if (l.some((f) => !Number.isFinite(f.limite) || !Number.isFinite(f.nota) || f.nota < 0 || f.nota > 100)) problemas.push(`${rot}: cada faixa precisa de um limite e de uma nota entre 0 e 100.`);
		if (new Set(l.map((f) => f.limite)).size !== l.length) problemas.push(`${rot}: há dois limites iguais.`);
	}
	const classes = faixas.classe || [];
	const rotulos = classes.map((f) => f.rotulo).sort().join('');
	if (rotulos !== 'ABCD') problemas.push('Classes: informe uma faixa para cada classe A, B, C e D.');
	else {
		const ord = ['A', 'B', 'C', 'D'].map((r) => classes.find((f) => f.rotulo === r).limite);
		if (!(ord[0] > ord[1] && ord[1] > ord[2] && ord[2] >= ord[3])) problemas.push('Classes: o IQF mínimo deve diminuir de A para D (ex.: A 85, B 70, C 50, D 0).');
		if (ord.some((v) => !Number.isFinite(v) || v < 0 || v > 100)) problemas.push('Classes: o IQF mínimo de cada classe fica entre 0 e 100.');
	}
	for (const f of faixas.penalidade || []) {
		if (!PENALIDADES[f.rotulo]) problemas.push(`Penalidade desconhecida: ${f.rotulo}.`);
		else if (!Number.isFinite(f.limite) || f.limite < 0 || f.limite > 100) problemas.push(`${PENALIDADES[f.rotulo]}: os pontos ficam entre 0 e 100.`);
	}
	return problemas;
}

module.exports.gravarFaixas = async function (req, res) {
	try {
		if (!await exigir(req, res, PERM.alterar)) return;
		const recebidas = (req.body && req.body.faixas) || {};
		const faixas = {};
		for (const ind of [...Object.keys(INDICADORES), 'classe', 'penalidade']) {
			faixas[ind] = (Array.isArray(recebidas[ind]) ? recebidas[ind] : []).map((f) => ({
				limite: numero(f.limite), nota: ind === 'classe' || ind === 'penalidade' ? 0 : numero(f.nota), rotulo: texto(f.rotulo).toUpperCase().slice(0, 20),
			}));
		}
		const problemas = conferirFaixas(faixas);
		if (problemas.length) throw new ErroParam(422, problemas.join(' '), problemas);
		const antes = (await config.parametrizacao()).faixas;
		await principal.transaction(async (t) => {
			await executar(`DELETE FROM ${PRI()}.fornecedor_avaliacao_faixa`, {}, t);
			for (const [ind, lista] of Object.entries(faixas)) {
				for (const f of lista) {
					await executar(`INSERT INTO ${PRI()}.fornecedor_avaliacao_faixa (INDICADOR, LIMITE, NOTA, ROTULO) VALUES (:ind, :limite, :nota, :rotulo)`, { ind, ...f }, t);
				}
			}
		});
		const resumo = (fx) => Object.fromEntries(Object.entries(fx).map(([k, l]) => [k, (l || []).map((f) => `${f.rotulo ? `${f.rotulo} ` : ''}${f.limite}${k === 'classe' || k === 'penalidade' ? '' : ` → ${f.nota}`}`).join('; ')]));
		await auditoria.registrar(req, {
			tabela: 'fornecedor_avaliacao_faixa', entidade: 'Faixas da avaliação de fornecedores', registroId: 0, acao: 'A',
			antes: resumo(antes), depois: resumo(faixas), rotulos: { ...INDICADORES, classe: 'Classes', penalidade: 'Penalidades' },
		}).catch((e) => console.error('[avaliacao_fornecedor_parametros] auditoria:', e.message));
		res.json({ ...(await config.parametrizacao()), message: 'Faixas gravadas. A nota é recalculada na próxima rotina (ou em Recalcular).' });
	} catch (e) {
		responderErro(res, e, 'gravar as faixas');
	}
};

module.exports.gravarDocumentos = async function (req, res) {
	try {
		if (!await exigir(req, res, PERM.alterar)) return;
		const lista = (Array.isArray(req.body && req.body.documentos) ? req.body.documentos : []).map((d, i) => ({
			id: parseInt(d.id, 10) || 0, nome: texto(d.nome).slice(0, 80), exige_validade: sn(d.exige_validade, 'S'),
			dias_aviso: Math.max(0, Math.min(180, parseInt(d.dias_aviso, 10) || 0)), ativo: sn(d.ativo, 'S'), ordem: parseInt(d.ordem, 10) || i + 1,
		}));
		const problemas = [];
		const nomes = new Set();
		lista.forEach((d, i) => {
			if (!d.nome) problemas.push(`Documento ${i + 1}: informe o nome.`);
			else if (nomes.has(d.nome.toLowerCase())) problemas.push(`Documento ${d.nome}: repetido.`);
			nomes.add(d.nome.toLowerCase());
		});
		if (problemas.length) throw new ErroParam(422, problemas.join(' '), problemas);
		let antes = [];
		await principal.transaction(async (t) => {
			antes = (await config.parametrizacao(t)).documentos;
			const ids = lista.map((d) => d.id).filter(Boolean);
			const removidos = antes.filter((d) => !ids.includes(d.id));
			if (removidos.length) {
				const emUso = await consultar(`SELECT DOCUMENTO_ID id, COUNT(*) qtd FROM ${PRI()}.fornecedor_documento WHERE DOCUMENTO_ID IN (:ids) GROUP BY DOCUMENTO_ID`, { ids: removidos.map((d) => d.id) }, t);
				if (emUso.length) {
					const n = emUso.map((u) => `${(removidos.find((d) => d.id === Number(u.id)) || {}).nome} (${u.qtd} fornecedor(es))`);
					throw new ErroParam(409, `Documento já entregue por fornecedores não pode ser excluído: ${n.join(', ')}. Inative-o em vez de excluir.`, n);
				}
				await executar(`DELETE FROM ${PRI()}.fornecedor_avaliacao_documento WHERE ID IN (:ids)`, { ids: removidos.map((d) => d.id) }, t);
				await executar(`DELETE FROM ${PRI()}.fornecedor_avaliacao_documento_categoria WHERE DOCUMENTO_ID IN (:ids)`, { ids: removidos.map((d) => d.id) }, t);
			}
			for (const d of lista) {
				if (d.id && antes.some((x) => x.id === d.id)) {
					await executar(`UPDATE ${PRI()}.fornecedor_avaliacao_documento SET NOME = :nome, EXIGE_VALIDADE = :exige_validade, DIAS_AVISO = :dias_aviso,
						ATIVO = :ativo, ORDEM = :ordem WHERE ID = :id`, d, t);
				} else {
					await executar(`INSERT INTO ${PRI()}.fornecedor_avaliacao_documento (NOME, EXIGE_VALIDADE, DIAS_AVISO, ATIVO, ORDEM)
						VALUES (:nome, :exige_validade, :dias_aviso, :ativo, :ordem)`, d, t);
				}
			}
		});
		const resumo = (l) => Object.fromEntries(l.map((d) => [d.nome, `${d.ativo === 'S' ? '' : '(inativo) '}${d.exige_validade === 'S' ? `com validade, aviso ${d.dias_aviso} dia(s) antes` : 'sem validade'}`]));
		await auditoria.registrar(req, {
			tabela: 'fornecedor_avaliacao_documento', entidade: 'Documentos da homologação de fornecedores', registroId: 0, acao: 'A',
			antes: resumo(antes), depois: resumo(lista),
		}).catch((e) => console.error('[avaliacao_fornecedor_parametros] auditoria:', e.message));
		res.json({ ...(await config.parametrizacao()), message: 'Documentos gravados.' });
	} catch (e) {
		responderErro(res, e, 'gravar os documentos');
	}
};

module.exports.conferirCategorias = conferirCategorias;
module.exports.conferirFaixas = conferirFaixas;
module.exports.normalizarCategoria = normalizarCategoria;
