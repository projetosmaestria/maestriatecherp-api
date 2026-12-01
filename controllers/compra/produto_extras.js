const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');

/*
 * Seções "Códigos extras" e "Comissão de montagem" do cadastro de produtos — itens do menu de contexto da consulta de
 * produtos do SAX desktop que viraram parte do cadastro (decisão de 28/11/2026), nas mesmas tabelas:
 *   - Códigos extras (Produtos.pas popCodigosExtrasClick → _Shared/uFrmCadCodigosExtras.pas):
 *     principal.produtos_codigos_extras (CODIGO_EXTRA varchar(20), CODIGO_BARRAS varchar(15)); o desktop apaga e
 *     regrava a lista e recusa código repetido na lista;
 *   - Comissão de montagem (popComissaoMontagem1Click → _Shared/uFrmComissaoMontagem.pas): publico.prod_comis_montagem
 *     (FILIAL, SETOR, VALOR_COMISSAO decimal(10,7)); empresa, setor e valor obrigatórios, uma linha por empresa e setor.
 * O desktop não confere permissão nesses dois itens: o SAX Web pede a 009.01 para ver e a 009.03 (Alterar) para gravar.
 * Comissão: só as empresas liberadas ao usuário aparecem e são regravadas (as das outras empresas ficam como estão).
 * Gravam na hora (não dependem do Salvar), com o log no próprio produto.
 *
 *   GET /produto/:id/codigos_extras        PUT { codigos: [{ codigo_extra, codigo_barras }] }
 *   GET /produto/:id/comissao_montagem     PUT { comissoes: [{ filial, setor, valor }] }
 *   GET /produto/:id/classificacao         PUT { classificacao_id } (0 tira)  — "Classificação do Produto"
 *       (popClassificacaoDoProduto → _Shared/ClassificacaoProd.pas): grava cad_prod.CLASSIFICACAO_ID; o desktop exige a
 *       009.41 (Classificação de Produtos) e aceita qualquer classificação cadastrada; o SAX Web aceita só as ativas.
 */

const PRI = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements = {}, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements = {}, transaction) => publico.query(sql, { replacements, transaction });

const CAD = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 009 - Cadastro';
const PERM = {
	consultar: { codigo: '009.01', nome: 'Consultar - Acesso pelo Menu', acao: 'consultar o cadastro de produtos' },
	codigos: { codigo: '009.03', nome: 'Alterar', acao: 'alterar os códigos extras de produtos' },
	comissao: { codigo: '009.03', nome: 'Alterar', acao: 'alterar a comissão de montagem de produtos' },
	classificacao: { codigo: '009.41', nome: 'Classificação de Produtos', acao: 'alterar a classificação de produtos' },
};
const aviso = (p) => `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAD} &gt; Marcar ${p.nome} (${p.codigo})</small>`;
const pode = (req, p) => helper.verificarPermissao(p.codigo, req.userId);
const texto = (v) => String(v ?? '').trim();
const numero = (v) => {
	if (v === null || v === undefined || v === '') return 0;
	const n = typeof v === 'number' ? v : Number(String(v).replace(/\./g, '').replace(',', '.'));
	return Number.isFinite(n) ? n : NaN;
};
const moeda = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 7 });

async function produtoDaRota(req, res, permissao) {
	if (!(await pode(req, permissao))) { res.status(403).json({ message: aviso(permissao) }); return null; }
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	const [p] = codigo ? await consultar('SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM cad_prod WHERE CODIGO = :codigo', { codigo }) : [];
	if (!p) { res.status(404).json({ message: 'Produto não encontrado.' }); return null; }
	return p;
}
const registrar = (req, p, antes, depois, rotulos) => auditoria.registrar(req, { tabela: 'cad_prod', entidade: 'Produto', registroId: p.codigo, acao: 'A', antes, depois, rotulos, descricao: p.descricao })
	.catch((e) => console.error('[produto_extras] auditoria:', e.message));

// ---------- Códigos extras ----------

const lerCodigos = (codigo, t) => consultar(`SELECT ID id, TRIM(CODIGO_EXTRA) codigo_extra, TRIM(COALESCE(CODIGO_BARRAS, '')) codigo_barras
	FROM ${PRI()}.produtos_codigos_extras WHERE PRODUTO_ID = :codigo ORDER BY ID`, { codigo }, t);
const textoCodigos = (lista) => lista.map((c) => `${c.codigo_extra}${c.codigo_barras ? ` (barras ${c.codigo_barras})` : ''}`).join('; ');

/** Validação sem banco: { codigos, problemas }. Linha sem código extra é ignorada (como o desktop). */
function validarCodigos(corpo) {
	const lista = Array.isArray(corpo && corpo.codigos) ? corpo.codigos : null;
	if (!lista) return { codigos: [], problemas: ['Informe a lista de códigos extras.'] };
	const problemas = [];
	const codigos = [];
	const vistos = new Set();
	lista.forEach((item, i) => {
		const extra = texto(item && item.codigo_extra);
		const barras = texto(item && item.codigo_barras);
		if (!extra) { if (barras) problemas.push(`Linha ${i + 1}: informe o código extra.`); return; }
		if (extra.length > 20) problemas.push(`Código extra "${extra}": no máximo 20 caracteres.`);
		if (barras.length > 15) problemas.push(`Código de barras "${barras}": no máximo 15 caracteres.`);
		const chave = extra.toLowerCase();
		if (vistos.has(chave)) { problemas.push(`O código extra "${extra}" está repetido na lista.`); return; }
		vistos.add(chave);
		codigos.push({ codigo_extra: extra, codigo_barras: barras });
	});
	return { codigos, problemas };
}

module.exports.codigos = async function (req, res) {
	try {
		const p = await produtoDaRota(req, res, PERM.consultar);
		if (!p) return;
		const podeAlterar = await pode(req, PERM.codigos);
		res.json({ produto: p.codigo, itens: await lerCodigos(p.codigo), pode_alterar: !!podeAlterar, aviso: podeAlterar ? '' : aviso(PERM.codigos) });
	} catch (erro) {
		console.error('Códigos extras do produto:', erro);
		res.status(500).json({ message: 'Erro ao consultar os códigos extras do produto.' });
	}
};

module.exports.gravarCodigos = async function (req, res) {
	try {
		const p = await produtoDaRota(req, res, PERM.codigos);
		if (!p) return;
		const { codigos, problemas } = validarCodigos(req.body);
		if (problemas.length) return res.status(422).json({ message: problemas.join('<br>'), problemas });
		const antes = await lerCodigos(p.codigo);
		if (textoCodigos(antes) === textoCodigos(codigos)) return res.json({ message: 'Nada foi alterado.', itens: antes });
		await publico.transaction(async (t) => {
			await executar(`DELETE FROM ${PRI()}.produtos_codigos_extras WHERE PRODUTO_ID = :codigo`, { codigo: p.codigo }, t);
			for (const c of codigos) {
				await executar(`INSERT INTO ${PRI()}.produtos_codigos_extras (PRODUTO_ID, CODIGO_EXTRA, CODIGO_BARRAS) VALUES (:codigo, :extra, :barras)`,
					{ codigo: p.codigo, extra: c.codigo_extra, barras: c.codigo_barras }, t);
			}
		});
		await registrar(req, p, { codigos_extras: textoCodigos(antes) }, { codigos_extras: textoCodigos(codigos) }, { codigos_extras: 'Códigos extras' });
		res.json({ message: 'Códigos extras gravados.', itens: await lerCodigos(p.codigo) });
	} catch (erro) {
		console.error('Gravar códigos extras:', erro);
		res.status(500).json({ message: 'Não foi possível gravar os códigos extras agora.' });
	}
};

// ---------- Comissão de montagem ----------

async function lerComissoes(req, codigo, t) {
	return consultar(`SELECT c.ID id, c.FILIAL filial, c.SETOR setor, c.VALOR_COMISSAO valor,
		(SELECT COALESCE(NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL)) FROM ${PRI()}.empresas e WHERE e.FILIAL = c.FILIAL LIMIT 1) empresa,
		(SELECT TRIM(s.NOME) FROM ${PRI()}.setores s WHERE s.CODIGO = c.SETOR LIMIT 1) setor_nome
		FROM prod_comis_montagem c WHERE c.PRODUTO_ID = :codigo${await filiais.condicao(req, 'c.FILIAL')} ORDER BY c.FILIAL, c.SETOR`, { codigo }, t)
		.then((l) => l.map((x) => ({ ...x, valor: Number(x.valor) || 0, empresa: x.empresa || `Empresa ${x.filial}`, setor_nome: x.setor_nome || `Setor ${x.setor}` })));
}
const textoComissoes = (lista) => lista.map((c) => `${c.empresa || c.filial} / ${c.setor_nome || c.setor}: ${moeda(c.valor)}`).join('; ');

/** Validação sem banco (setores = setores das empresas liberadas { codigo, filial, nome }): { comissoes, problemas }. */
function validarComissoes(corpo, setores) {
	const lista = Array.isArray(corpo && corpo.comissoes) ? corpo.comissoes : null;
	if (!lista) return { comissoes: [], problemas: ['Informe a lista de comissões.'] };
	const porSetor = new Map(setores.map((s) => [Number(s.codigo), s]));
	const problemas = [];
	const comissoes = [];
	const vistos = new Set();
	lista.forEach((item, i) => {
		const filial = Number(item && item.filial) || 0;
		const setor = Number(item && item.setor) || 0;
		const valor = numero(item && item.valor);
		const linha = `Linha ${i + 1}`;
		if (!filial) { problemas.push(`${linha}: informe a empresa.`); return; }
		if (!setor) { problemas.push(`${linha}: informe o setor.`); return; }
		const s = porSetor.get(setor);
		if (!s || Number(s.filial) !== filial) { problemas.push(`${linha}: o setor ${setor} não é da empresa ${filial} ou a empresa não está liberada para você.`); return; }
		if (Number.isNaN(valor) || valor <= 0) { problemas.push(`${linha}: informe um valor de comissão maior que zero.`); return; }
		if (valor > 999.9999999) { problemas.push(`${linha}: o valor da comissão vai até 999,9999999.`); return; }
		const chave = `${filial}:${setor}`;
		if (vistos.has(chave)) { problemas.push(`${linha}: a empresa ${filial} e o setor ${s.nome} já estão na lista.`); return; }
		vistos.add(chave);
		comissoes.push({ filial, setor, valor, setor_nome: s.nome, empresa: s.empresa });
	});
	return { comissoes, problemas };
}

async function setoresLiberados(req, t) {
	return consultar(`SELECT s.CODIGO codigo, s.FILIAL filial, TRIM(s.NOME) nome, IF(s.ATIVO = 'S', 'S', 'N') ativo,
		(SELECT COALESCE(NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL)) FROM ${PRI()}.empresas e WHERE e.FILIAL = s.FILIAL LIMIT 1) empresa
		FROM ${PRI()}.setores s WHERE 1 = 1${await filiais.condicao(req, 's.FILIAL')} ORDER BY s.FILIAL, s.NOME`, {}, t);
}

module.exports.comissoes = async function (req, res) {
	try {
		const p = await produtoDaRota(req, res, PERM.consultar);
		if (!p) return;
		const [itens, setores, podeAlterar] = await Promise.all([lerComissoes(req, p.codigo), setoresLiberados(req), pode(req, PERM.comissao)]);
		const empresas = [...new Map(setores.map((s) => [Number(s.filial), { filial: Number(s.filial), nome: s.empresa || `Empresa ${s.filial}` }])).values()];
		res.json({ produto: p.codigo, itens, empresas, setores: setores.filter((s) => s.ativo === 'S'), pode_alterar: !!podeAlterar, aviso: podeAlterar ? '' : aviso(PERM.comissao) });
	} catch (erro) {
		console.error('Comissão de montagem do produto:', erro);
		res.status(500).json({ message: 'Erro ao consultar a comissão de montagem do produto.' });
	}
};

module.exports.gravarComissoes = async function (req, res) {
	try {
		const p = await produtoDaRota(req, res, PERM.comissao);
		if (!p) return;
		const setores = await setoresLiberados(req);
		const { comissoes, problemas } = validarComissoes(req.body, setores);
		if (problemas.length) return res.status(422).json({ message: problemas.join('<br>'), problemas });
		const antes = await lerComissoes(req, p.codigo);
		if (textoComissoes(antes) === textoComissoes(comissoes)) return res.json({ message: 'Nada foi alterado.', itens: antes });
		// Só as linhas das empresas liberadas são regravadas
		const liberadas = await filiais.condicao(req, 'FILIAL');
		await publico.transaction(async (t) => {
			await executar(`DELETE FROM prod_comis_montagem WHERE PRODUTO_ID = :codigo${liberadas}`, { codigo: p.codigo }, t);
			for (const c of comissoes) {
				await executar('INSERT INTO prod_comis_montagem (PRODUTO_ID, FILIAL, SETOR, VALOR_COMISSAO) VALUES (:codigo, :filial, :setor, :valor)',
					{ codigo: p.codigo, filial: c.filial, setor: c.setor, valor: c.valor }, t);
			}
		});
		await registrar(req, p, { comissao_montagem: textoComissoes(antes) }, { comissao_montagem: textoComissoes(comissoes) }, { comissao_montagem: 'Comissão de montagem' });
		res.json({ message: 'Comissão de montagem gravada.', itens: await lerComissoes(req, p.codigo) });
	} catch (erro) {
		console.error('Gravar comissão de montagem:', erro);
		res.status(500).json({ message: 'Não foi possível gravar a comissão de montagem agora.' });
	}
};

// ---------- Classificação do produto ----------

async function lerClassificacao(codigo, t) {
	const [c] = await consultar(`SELECT p.CLASSIFICACAO_ID id, TRIM(c.NOME) nome, TRIM(c.COD_CLASSIFICACAO) classificacao, c.ATIVO ativo
		FROM cad_prod p LEFT JOIN classificacao_produto c ON c.ID = p.CLASSIFICACAO_ID WHERE p.CODIGO = :codigo`, { codigo }, t);
	if (!c || !Number(c.id)) return null;
	// Caminho (nomes dos níveis acima), como a árvore da tela de classificações
	const partes = String(c.classificacao || '').split('.');
	const acima = partes.slice(0, -1).map((_, i) => partes.slice(0, i + 1).join('.'));
	const pais = acima.length ? await consultar('SELECT TRIM(COD_CLASSIFICACAO) cod, TRIM(NOME) nome FROM classificacao_produto WHERE COD_CLASSIFICACAO IN (:acima)', { acima }, t) : [];
	const caminho = acima.map((a) => (pais.find((x) => x.cod === a) || {}).nome).filter(Boolean);
	return { id: Number(c.id), nome: c.nome || null, classificacao: c.classificacao || '', ativo: c.ativo === 'N' ? 'N' : 'S', caminho, orfa: !c.nome };
}
const textoClassificacao = (c) => (c ? `${c.classificacao ? `${c.classificacao} - ` : ''}${c.nome || `Classificação ${c.id} (não encontrada)`}` : '');

module.exports.classificacao = async function (req, res) {
	try {
		const p = await produtoDaRota(req, res, PERM.consultar);
		if (!p) return;
		const podeAlterar = await pode(req, PERM.classificacao);
		res.json({ produto: p.codigo, classificacao: await lerClassificacao(p.codigo), pode_alterar: !!podeAlterar, aviso: podeAlterar ? '' : aviso(PERM.classificacao) });
	} catch (erro) {
		console.error('Classificação do produto:', erro);
		res.status(500).json({ message: 'Erro ao consultar a classificação do produto.' });
	}
};

module.exports.gravarClassificacao = async function (req, res) {
	try {
		const p = await produtoDaRota(req, res, PERM.classificacao);
		if (!p) return;
		const id = Number(req.body && req.body.classificacao_id) || 0;
		if (id < 0) return res.status(422).json({ message: 'Classificação inválida.' });
		if (id) {
			const [c] = await consultar("SELECT ID, ATIVO FROM classificacao_produto WHERE ID = :id", { id });
			if (!c) return res.status(422).json({ message: `Classificação ${id} não encontrada.` });
			if (c.ATIVO === 'N') return res.status(422).json({ message: 'Essa classificação está inativa; escolha uma ativa.' });
		}
		const antes = await lerClassificacao(p.codigo);
		if ((antes ? antes.id : 0) === id) return res.json({ message: 'Nada foi alterado.', classificacao: antes });
		await executar('UPDATE cad_prod SET CLASSIFICACAO_ID = :id WHERE CODIGO = :codigo', { id, codigo: p.codigo });
		const depois = await lerClassificacao(p.codigo);
		await registrar(req, p, { classificacao: textoClassificacao(antes) }, { classificacao: textoClassificacao(depois) }, { classificacao: 'Classificação do produto' });
		res.json({ message: id ? 'Classificação gravada.' : 'Classificação retirada do produto.', classificacao: depois });
	} catch (erro) {
		console.error('Gravar classificação do produto:', erro);
		res.status(500).json({ message: 'Não foi possível gravar a classificação do produto agora.' });
	}
};

/** Exclusão do produto: tira a comissão de montagem (os códigos extras saem pela chave estrangeira ON DELETE CASCADE). */
async function apagarDoProduto(codigo, transaction) {
	await executar('DELETE FROM prod_comis_montagem WHERE PRODUTO_ID = :codigo', { codigo }, transaction);
	await executar(`DELETE FROM ${PRI()}.produtos_codigos_extras WHERE PRODUTO_ID = :codigo`, { codigo }, transaction);
}

module.exports.apagarDoProduto = apagarDoProduto;
module.exports.interno = { validarCodigos, validarComissoes, textoCodigos, textoComissoes };
