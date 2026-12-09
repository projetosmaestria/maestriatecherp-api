const banco = require('../../services/enderecamento/banco');
const comum = require('../../services/enderecamento/comum');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const localProduto = require('../../services/enderecamento/local_produto');
const { permitido } = require('../../middlewares/permissao_enderecamento');

/*
 * Produtos do endereço (principal.vinculo_prod_enderecamento). Decisão 10 de docs/enderecamento/decisoes.md:
 * - gravação em transação, comparando o que está gravado (sai, entra, muda), com auditoria por endereço;
 * - mínimo e máximo decimais (unidade base do produto); com a área "exige mínimo e máximo", os produtos incluídos ou
 *   alterados precisam dos dois (os já gravados sem eles continuam, para não travar quem só acrescenta um produto);
 * - endereço principal: um por produto e setor de estoque (o mostrado na separação; sem principal, o primeiro pelo
 *   nome). Marcar um desmarca o principal do mesmo produto nos outros endereços do mesmo setor de estoque;
 * - produto com pedido de reposição pendente no endereço não sai (409);
 * - prod_setor.LOCAL_PRODUTO (decisão 11): na mesma transação, os produtos incluídos, retirados ou com o principal
 *   trocado recebem no setor de estoque da área o nome do endereço principal (sem principal, o primeiro pelo nome),
 *   com histórico em prod_setor_historico; sem endereço ativo no setor, o texto digitado no desktop fica, salvo se for
 *   o nome deste endereço (produto retirado): aí o local fica vazio (services/enderecamento/local_produto.js).
 * Permissão 1039.06 (Vincular produtos) para gravar; o GET não confere (aplicativo).
 */

const PERMISSAO = { vincular: '1039.06' };
const LOG = { tabela: 'vinculo_prod_enderecamento', entidade: 'Produtos do endereço' };

const PRI = () => banco.PRI();
const PUB = () => banco.PUB();
const n = (v) => Number(v) || 0;
const fmt = (v) => n(v).toLocaleString('pt-BR', { maximumFractionDigits: 4 });

/** Endereço com a área (setor de estoque, exige mín./máx.) e a empresa; null se não existe. */
async function lerEndereco(codigo, transaction) {
	const [e] = await banco.consultar(`SELECT e.codigo, e.nome, e.ativo, e.id_filial, e.id_area, a.setor_id setor_estoque_id, COALESCE(a.exige_qtd_min_max, 'N') exige
		FROM ${PRI()}.enderecamento e LEFT JOIN ${PRI()}.enderecamento_area a ON a.codigo = e.id_area WHERE e.codigo = :codigo`, { codigo }, transaction);
	return e ? { ...e, codigo: Number(e.codigo), id_filial: e.id_filial === null ? null : Number(e.id_filial), setor_estoque_id: e.setor_estoque_id === null ? null : Number(e.setor_estoque_id) } : null;
}

const SELECT_VINCULO = () => `SELECT v.codigo, v.enderecamento_id, v.produto_id, v.qtd_minima, v.qtd_maxima, v.principal,
	p.DESCRICAO produto_descricao, p.ATIVO produto_ativo, p.NUM_FABRICANTE produto_num_fabricante, p.OUTRO_COD produto_outro_cod,
	e.nome endereco_nome, e.ativo endereco_ativo, e.seta, e.id_filial, e.id_area, e.id_setor, a.descricao area_descricao, a.setor_id setor_estoque_id, st.descricao setor_descricao,
	COALESCE(NULLIF(TRIM(emp.NOME_REDUZ), ''), NULLIF(TRIM(emp.NOME_FANTASIA), ''), TRIM(emp.RAZAO_SOCIAL)) filial_nome
	FROM ${PRI()}.vinculo_prod_enderecamento v
	JOIN ${PRI()}.enderecamento e ON e.codigo = v.enderecamento_id
	LEFT JOIN ${PRI()}.enderecamento_area a ON a.codigo = e.id_area
	LEFT JOIN ${PRI()}.enderecamento_setor st ON st.codigo = e.id_setor
	LEFT JOIN ${PRI()}.empresas emp ON emp.FILIAL = e.id_filial
	LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = v.produto_id`;

/** Vínculo no formato de sempre (produto como objeto, que o aplicativo lê). */
function formatar(l) {
	return {
		codigo: Number(l.codigo), enderecamento_id: Number(l.enderecamento_id), produto_id: l.produto_id === null ? null : Number(l.produto_id),
		qtd_minima: n(l.qtd_minima), qtd_maxima: n(l.qtd_maxima), principal: l.principal === 'S' ? 'S' : 'N',
		produto: l.produto_id ? { codigo: Number(l.produto_id), descricao: l.produto_descricao || '', ativo: l.produto_ativo, num_fabricante: l.produto_num_fabricante || '', outro_cod: l.produto_outro_cod || '' } : null,
		enderecamento: {
			codigo: Number(l.enderecamento_id), nome: l.endereco_nome, ativo: Number(l.endereco_ativo) === 1, id_filial: l.id_filial === null ? null : Number(l.id_filial),
			filial_nome: l.filial_nome || '', id_area: l.id_area === null ? null : Number(l.id_area), id_setor: l.id_setor === null ? null : Number(l.id_setor),
			area_descricao: l.area_descricao || '', setor_descricao: l.setor_descricao || '', setor_estoque_id: l.setor_estoque_id === null ? null : Number(l.setor_estoque_id),
		},
	};
}

/** Foto dos produtos do endereço para o log: { p<produto>: 'Mín. x / Máx. y / principal' } + rótulos. */
function paraLog(vinculos) {
	const valores = {};
	const rotulos = {};
	for (const v of vinculos) {
		const chave = `p${v.produto_id}`;
		valores[chave] = `Mín. ${fmt(v.qtd_minima)} / Máx. ${fmt(v.qtd_maxima)}${v.principal === 'S' ? ' / principal' : ''}`;
		rotulos[chave] = `Produto ${v.produto_id}${v.produto && v.produto.descricao ? ` - ${String(v.produto.descricao).trim()}` : ''}`;
	}
	return { valores, rotulos };
}

async function vinculosDoEndereco(codigo, transaction) {
	return (await banco.consultar(`${SELECT_VINCULO()} WHERE v.enderecamento_id = :codigo ORDER BY p.DESCRICAO, v.codigo`, { codigo }, transaction)).map(formatar);
}

/** GET /vinculo_prod_enderecamento?enderecamento_id= | ?produto_id= — lista (array), como antes. */
module.exports.index = async function (req, res) {
	try {
		const q = req.query || {};
		const endereco = comum.codigo(q.enderecamento_id);
		const produto = comum.codigo(q.produto_id);
		if (!(endereco > 0) && !(produto > 0)) return res.json([]);
		if (endereco > 0) {
			const e = await lerEndereco(endereco);
			if (!e || !(await filiais.liberada(req, e.id_filial))) return comum.naoEncontrado(res, 'Endereço não encontrado.');
		}
		const where = ['1 = 1'];
		const repl = {};
		if (endereco > 0) { where.push('v.enderecamento_id = :endereco'); repl.endereco = endereco; }
		if (produto > 0) { where.push('v.produto_id = :produto'); repl.produto = produto; }
		if (comum.simNao(q.ativo) === 'S') where.push('e.ativo = 1');
		const linhas = await banco.consultar(`${SELECT_VINCULO()} WHERE ${where.join(' AND ')}${await filiais.condicao(req, 'e.id_filial')} ORDER BY e.nome, p.DESCRICAO, v.codigo`, repl);
		res.json(linhas.map(formatar));
	} catch (erro) {
		comum.falha(res, erro, 'listar os produtos do endereço');
	}
};

/** Desmarca o principal do produto nos outros endereços do mesmo setor de estoque (e da mesma empresa). Devolve os endereços afetados. */
async function desmarcarOutrosPrincipais(endereco, produtoId, t) {
	const outros = await banco.consultar(`SELECT v.codigo, v.enderecamento_id, e.nome, p.DESCRICAO produto_descricao FROM ${PRI()}.vinculo_prod_enderecamento v
		JOIN ${PRI()}.enderecamento e ON e.codigo = v.enderecamento_id JOIN ${PRI()}.enderecamento_area a ON a.codigo = e.id_area
		LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = v.produto_id
		WHERE v.produto_id = :produto AND v.principal = 'S' AND v.enderecamento_id <> :endereco AND a.setor_id = :setor AND e.id_filial <=> :filial FOR UPDATE`,
	{ produto: produtoId, endereco: endereco.codigo, setor: endereco.setor_estoque_id, filial: endereco.id_filial }, t);
	if (outros.length) await banco.executar(`UPDATE ${PRI()}.vinculo_prod_enderecamento SET principal = 'N' WHERE codigo IN (:c)`, { c: outros.map((o) => o.codigo) }, t);
	return outros.map((o) => ({ endereco: Number(o.enderecamento_id), nome: o.nome, produto: produtoId, descricao: String(o.produto_descricao || '').trim() }));
}

/** Registra no log dos outros endereços que o produto deixou de ser principal neles. */
async function logOutrosPrincipais(req, afetados, enderecoNovo) {
	for (const a of afetados) {
		await auditoria.registrar(req, {
			...LOG, registroId: a.endereco, acao: 'A', descricao: a.nome,
			antes: { [`p${a.produto}`]: 'principal' }, depois: { [`p${a.produto}`]: `principal passou ao endereço ${enderecoNovo}` },
			rotulos: { [`p${a.produto}`]: `Produto ${a.produto}${a.descricao ? ` - ${a.descricao}` : ''}` },
		});
	}
}

/**
 * LOCAL_PRODUTO dos produtos tocados no setor de estoque do endereço (na transação do vínculo). O nome deste endereço vai
 * como `saiu`: produto que ficou sem endereço ativo no setor e tinha este nome como local fica com o local vazio.
 */
async function atualizarLocais(req, endereco, produtos, t) {
	if (!endereco.setor_estoque_id || !produtos.length) return [];
	return localProduto.atualizarPeloEndereco({ setor: endereco.setor_estoque_id, produtos, usuario: req.userId, saiu: endereco.nome }, { transaction: t });
}

/** principal: 'S'/'N'/true/false; undefined = mantém o que está gravado. */
function principalDe(valor) {
	if (valor === undefined || valor === null || valor === '') return undefined;
	if (valor === true) return 'S';
	if (valor === false) return 'N';
	return comum.simNao(valor) || undefined;
}

/**
 * POST /vinculo_prod_enderecamento/sync (1039.06) — { enderecamento_id, produtos: [{ produto_id, qtd_minima, qtd_maxima, principal? }] }
 * Troca a lista de produtos do endereço pela enviada (o aplicativo e a tela mandam a lista inteira).
 */
module.exports.sync = async function (req, res) {
	if (!(await permitido(req, res, PERMISSAO.vincular))) return;
	try {
		const body = req.body || {};
		const enderecoId = comum.codigo(body.enderecamento_id);
		if (!(enderecoId > 0)) return comum.invalido(res, ['Informe o endereço']);
		const endereco = await lerEndereco(enderecoId);
		if (!endereco || !(await filiais.liberada(req, endereco.id_filial))) return comum.naoEncontrado(res, 'Endereço não encontrado.');

		const lista = Array.isArray(body.produtos) ? body.produtos : [];
		const atuais = await vinculosDoEndereco(enderecoId);
		const porProduto = Object.fromEntries(atuais.map((v) => [v.produto_id, v]));
		const problemas = [];
		const novos = [];
		const vistos = new Set();
		for (const [i, item] of lista.entries()) {
			const p = item && typeof item === 'object' ? item : { produto_id: item };
			const produtoId = comum.codigo(p.produto_id ?? (p.produto && p.produto.codigo));
			const rotulo = produtoId > 0 ? `Produto ${produtoId}` : `Linha ${i + 1}`;
			if (!(produtoId > 0)) { problemas.push(`${rotulo}: informe o produto`); continue; }
			if (vistos.has(produtoId)) { problemas.push(`${rotulo}: aparece mais de uma vez`); continue; }
			vistos.add(produtoId);
			const atual = porProduto[produtoId];
			const min = comum.quantidade(p.qtd_minima);
			const max = comum.quantidade(p.qtd_maxima);
			// Campo não enviado mantém o que está gravado (vazio enviado = 0)
			const manter = (campo, valor) => (p[campo] === undefined && atual ? n(atual[campo]) : (valor === null ? 0 : valor));
			const linha = { produto_id: produtoId, qtd_minima: manter('qtd_minima', min), qtd_maxima: manter('qtd_maxima', max), principal: principalDe(p.principal) ?? (atual ? atual.principal : 'N') };
			if (Number.isNaN(min) || linha.qtd_minima < 0) problemas.push(`${rotulo}: quantidade mínima inválida`);
			if (Number.isNaN(max) || linha.qtd_maxima < 0) problemas.push(`${rotulo}: quantidade máxima inválida`);
			if (linha.qtd_maxima > 0 && linha.qtd_minima > linha.qtd_maxima) problemas.push(`${rotulo}: a quantidade mínima (${fmt(linha.qtd_minima)}) é maior que a máxima (${fmt(linha.qtd_maxima)})`);
			const mudou = !atual || n(atual.qtd_minima) !== linha.qtd_minima || n(atual.qtd_maxima) !== linha.qtd_maxima;
			if (endereco.exige === 'S' && mudou && !(linha.qtd_minima > 0 && linha.qtd_maxima > 0)) problemas.push(`${rotulo}: a área deste endereço exige quantidade mínima e máxima`);
			if (linha.principal === 'S' && !endereco.setor_estoque_id) problemas.push(`${rotulo}: o endereço não tem setor de estoque (confira a área); não dá para marcá-lo como principal`);
			novos.push({ ...linha, atual });
		}
		// Produtos que existem e (os incluídos) estão ativos
		const codigos = novos.map((v) => v.produto_id);
		if (codigos.length) {
			const existentes = Object.fromEntries((await banco.consultar(`SELECT CODIGO codigo, DESCRICAO descricao, ATIVO ativo FROM ${PUB()}.cad_prod WHERE CODIGO IN (:codigos)`, { codigos }))
				.map((p) => [Number(p.codigo), p]));
			for (const v of novos) {
				const p = existentes[v.produto_id];
				if (!p) problemas.push(`Produto ${v.produto_id}: não existe`);
				else if (!v.atual && p.ativo === 'N') problemas.push(`Produto ${v.produto_id} (${String(p.descricao || '').trim()}): está inativo`);
			}
		}
		if (problemas.length) return comum.invalido(res, problemas);

		// Produtos que saem com reposição pendente neste endereço: nada é gravado (409)
		const saem = atuais.filter((v) => !vistos.has(v.produto_id));
		if (saem.length) {
			const pendentes = await banco.consultar(`SELECT produto_id, COUNT(*) qtd FROM ${PRI()}.vinculo_prod_ender_requisicao
				WHERE enderecamento_id = :e AND situacao = 'P' AND produto_id IN (:p) GROUP BY produto_id`, { e: enderecoId, p: saem.map((v) => v.produto_id) });
			if (pendentes.length) {
				const bloqueados = pendentes.map((l) => `Produto ${l.produto_id}: ${l.qtd} pedido(s) de reposição pendente(s)`);
				return comum.erro(res, 409, `Nenhuma alteração foi gravada: produto com reposição pendente não sai do endereço; finalize a reposição antes. ${bloqueados.join('; ')}`, { bloqueados });
			}
		}

		let afetados = [];
		await banco.transacao(async (t) => {
			// Trava o endereço: duas gravações simultâneas do mesmo endereço ficam em fila
			await banco.consultar(`SELECT codigo FROM ${PRI()}.enderecamento WHERE codigo = :e FOR UPDATE`, { e: enderecoId }, t);
			if (saem.length) await banco.executar(`DELETE FROM ${PRI()}.vinculo_prod_enderecamento WHERE enderecamento_id = :e AND produto_id IN (:p)`, { e: enderecoId, p: saem.map((v) => v.produto_id) }, t);
			for (const v of novos) {
				const dados = { e: enderecoId, produto: v.produto_id, min: v.qtd_minima, max: v.qtd_maxima, principal: v.principal };
				if (!v.atual) {
					await banco.inserir(`INSERT INTO ${PRI()}.vinculo_prod_enderecamento (enderecamento_id, produto_id, qtd_minima, qtd_maxima, principal) VALUES (:e, :produto, :min, :max, :principal)`, dados, t);
				} else if (n(v.atual.qtd_minima) !== v.qtd_minima || n(v.atual.qtd_maxima) !== v.qtd_maxima || v.atual.principal !== v.principal) {
					await banco.executar(`UPDATE ${PRI()}.vinculo_prod_enderecamento SET qtd_minima = :min, qtd_maxima = :max, principal = :principal WHERE codigo = :codigo`, { ...dados, codigo: v.atual.codigo }, t);
				}
				if (v.principal === 'S' && (!v.atual || v.atual.principal !== 'S')) afetados = afetados.concat(await desmarcarOutrosPrincipais(endereco, v.produto_id, t));
			}
			// Local do produto: os que entraram, saíram ou trocaram o principal (decisão 11)
			const tocados = saem.map((v) => v.produto_id).concat(novos.filter((v) => !v.atual || v.atual.principal !== v.principal).map((v) => v.produto_id));
			await atualizarLocais(req, endereco, tocados, t);
		});

		const depois = await vinculosDoEndereco(enderecoId);
		const a = paraLog(atuais);
		const d = paraLog(depois);
		await auditoria.registrar(req, { ...LOG, registroId: enderecoId, acao: 'A', antes: a.valores, depois: d.valores, rotulos: { ...a.rotulos, ...d.rotulos }, descricao: endereco.nome });
		await logOutrosPrincipais(req, afetados, endereco.nome);
		const avisos = afetados.map((x) => `O produto ${x.produto} deixou de ser principal no endereço ${x.nome}.`);
		res.json({ success: true, data: depois, avisos });
	} catch (erro) {
		if (erro && erro.original && erro.original.code === 'ER_DUP_ENTRY') return comum.invalido(res, ['Produto repetido no endereço']);
		comum.falha(res, erro, 'gravar os produtos do endereço');
	}
};

/** PUT /vinculo_prod_enderecamento/principal (1039.06) — { enderecamento_id, produto_id, principal: 'S' | 'N' } */
module.exports.principal = async function (req, res) {
	if (!(await permitido(req, res, PERMISSAO.vincular))) return;
	try {
		const body = req.body || {};
		const enderecoId = comum.codigo(body.enderecamento_id);
		const produtoId = comum.codigo(body.produto_id);
		const problemas = [];
		if (!(enderecoId > 0)) problemas.push('Informe o endereço');
		if (!(produtoId > 0)) problemas.push('Informe o produto');
		if (problemas.length) return comum.invalido(res, problemas);
		const endereco = await lerEndereco(enderecoId);
		if (!endereco || !(await filiais.liberada(req, endereco.id_filial))) return comum.naoEncontrado(res, 'Endereço não encontrado.');
		const principal = principalDe(body.principal) || 'S';
		const atuais = await vinculosDoEndereco(enderecoId);
		const vinculo = atuais.find((v) => v.produto_id === produtoId);
		if (!vinculo) return comum.invalido(res, [`O produto ${produtoId} não está neste endereço`]);
		if (principal === 'S' && !endereco.setor_estoque_id) return comum.invalido(res, ['O endereço não tem setor de estoque (confira a área); não dá para marcá-lo como principal']);
		let afetados = [];
		await banco.transacao(async (t) => {
			await banco.executar(`UPDATE ${PRI()}.vinculo_prod_enderecamento SET principal = :principal WHERE codigo = :codigo`, { principal, codigo: vinculo.codigo }, t);
			if (principal === 'S') afetados = await desmarcarOutrosPrincipais(endereco, produtoId, t);
			await atualizarLocais(req, endereco, [produtoId], t);
		});
		const depois = await vinculosDoEndereco(enderecoId);
		const a = paraLog(atuais.filter((v) => v.produto_id === produtoId));
		const d = paraLog(depois.filter((v) => v.produto_id === produtoId));
		await auditoria.registrar(req, { ...LOG, registroId: enderecoId, acao: 'A', antes: a.valores, depois: d.valores, rotulos: d.rotulos, descricao: endereco.nome });
		await logOutrosPrincipais(req, afetados, endereco.nome);
		res.json({ success: true, data: depois, avisos: afetados.map((x) => `O produto ${x.produto} deixou de ser principal no endereço ${x.nome}.`) });
	} catch (erro) {
		comum.falha(res, erro, 'marcar o endereço principal');
	}
};

/** DELETE /vinculo_prod_enderecamento/:id (1039.06) — retira TODOS os produtos do endereço :id (como antes). */
module.exports.deleteByEnderecamento = async function (req, res) {
	if (!(await permitido(req, res, PERMISSAO.vincular))) return;
	try {
		const enderecoId = comum.codigo(req.params.id);
		const endereco = enderecoId > 0 ? await lerEndereco(enderecoId) : null;
		if (!endereco || !(await filiais.liberada(req, endereco.id_filial))) return comum.naoEncontrado(res, 'Endereço não encontrado.');
		const [p] = await banco.consultar(`SELECT COUNT(*) qtd FROM ${PRI()}.vinculo_prod_ender_requisicao WHERE enderecamento_id = :e AND situacao = 'P'`, { e: enderecoId });
		if (n(p && p.qtd)) return comum.erro(res, 409, `Os produtos não foram retirados: o endereço tem ${n(p.qtd)} pedido(s) de reposição pendente(s); finalize a reposição antes.`);
		const atuais = await vinculosDoEndereco(enderecoId);
		await banco.transacao(async (t) => {
			await banco.executar(`DELETE FROM ${PRI()}.vinculo_prod_enderecamento WHERE enderecamento_id = :e`, { e: enderecoId }, t);
			await atualizarLocais(req, endereco, atuais.map((v) => v.produto_id), t);
		});
		const a = paraLog(atuais);
		await auditoria.registrar(req, { ...LOG, registroId: enderecoId, acao: 'A', antes: a.valores, depois: {}, rotulos: a.rotulos, descricao: endereco.nome });
		res.json({ success: true });
	} catch (erro) {
		comum.falha(res, erro, 'retirar os produtos do endereço');
	}
};

/** GET /vinculo_prod_enderecamento/por_codigo_barras/:barcode — endereços ativos do produto (lista), como antes. */
module.exports.getByProductBarcode = async function (req, res) {
	try {
		const codigo = String(req.params.barcode || '').trim();
		if (!codigo) return res.json([]);
		const [produto] = await banco.consultar(`SELECT p.CODIGO codigo FROM ${PUB()}.cad_prod p
			WHERE p.NUM_FABRICANTE = :codigo OR p.OUTRO_COD = :codigo
			   OR EXISTS (SELECT 1 FROM ${PUB()}.unid_prod u WHERE u.PRODUTO = p.CODIGO AND u.CODIGO_BARRAS = :codigo) LIMIT 1`, { codigo });
		if (!produto) return res.json([]);
		const linhas = await banco.consultar(`${SELECT_VINCULO()} WHERE v.produto_id = :produto AND e.ativo = 1${await filiais.condicao(req, 'e.id_filial')}
			ORDER BY v.principal = 'S' DESC, e.nome`, { produto: Number(produto.codigo) });
		res.json(linhas.map((l) => {
			const v = formatar(l);
			return {
				codigo: v.enderecamento.codigo, nome: v.enderecamento.nome, ativo: v.enderecamento.ativo, id_filial: v.enderecamento.id_filial,
				id_area: v.enderecamento.id_area, id_setor: v.enderecamento.id_setor, seta: l.seta || null,
				area: v.enderecamento.id_area ? { codigo: v.enderecamento.id_area, descricao: v.enderecamento.area_descricao, setor_id: v.enderecamento.setor_estoque_id } : null,
				setor: v.enderecamento.id_setor ? { codigo: v.enderecamento.id_setor, descricao: v.enderecamento.setor_descricao } : null,
				qtd_minima: v.qtd_minima, qtd_maxima: v.qtd_maxima, principal: v.principal,
			};
		}));
	} catch (erro) {
		comum.falha(res, erro, 'buscar os endereços do produto');
	}
};

module.exports._interno = { PERMISSAO, formatar, paraLog, atualizarLocais };
