const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { statusDoErro, MENSAGEM_OCUPADO, bancoOcupado } = require('../../utils/erro_banco');
const b = require('../../services/financeiro/baixa/banco');
const cadastro = require('../../services/vendas/mdfe_cadastro');

/*
 * Cadastro de MDF-e (SAX desktop: u_cadastroMDFE.pas): só a parte HTTP (permissão, empresas do usuário, resposta e
 * auditoria). As regras ficam em services/vendas/mdfe_cadastro/.
 * Permissão: o desktop não confere nenhuma no cadastro (abre pelo menu e pelo Gerenciador de MDF-e, que exige a
 * 033.01); aqui a 033.01 vale para as leituras do formulário, incluir e alterar.
 */

const { consulta, gravacao, tabelas: t } = cadastro;
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Faturamento &gt; 033 - Gerenciador de faturamentos';

async function barrarSemPermissao(req, res, acao) {
	if (await helper.verificarPermissao(t.PERMISSAO.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${t.PERMISSAO.funcao}</small>`,
		permissao: t.PERMISSAO.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof consulta.ErroCadastroMdfe) return res.status(erro.status).json({ message: erro.message, ...erro.detalhes });
	if (bancoOcupado(erro)) return res.status(503).json({ message: MENSAGEM_OCUPADO });
	console.error(`MDF-e (cadastro): erro ao ${contexto}:`, erro);
	return res.status(statusDoErro(erro)).json({ message: `Erro ao ${contexto}.` });
}

const filialLiberadaDe = (req) => (filial) => filiais.liberada(req, filial);
const numeroPositivo = (v) => (/^\d{1,10}$/.test(String(v || '')) ? Number(v) : 0);

/** Embrulha cada rota: confere a permissão e responde o erro padronizado. */
const rota = (acao, contexto, fn) => async (req, res) => {
	try {
		if (await barrarSemPermissao(req, res, acao)) return;
		await fn(req, res);
	} catch (erro) {
		responderErro(res, erro, contexto);
	}
};

/** GET /mdfe/cadastro/opcoes — listas da tela, empresas liberadas e o vendedor padrão. */
module.exports.opcoes = rota('cadastrar MDF-e', 'carregar as opções do MDF-e', async (req, res) => {
	const [usuario] = await b.consultar(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${b.PUB()}.cad_vend WHERE CODIGO = :codigo`, { codigo: Number(req.userId) || 0 });
	res.json(await consulta.opcoes({ condicaoEmpresas: await filiais.condicao(req, 'e.FILIAL'), usuario: usuario ? { codigo: Number(usuario.codigo), nome: usuario.nome } : null }));
});

/** GET /mdfe/cadastro/empresa/:filial?transacao= — transações e séries de MDF-e, RNTRC e local da empresa. */
module.exports.empresa = rota('cadastrar MDF-e', 'carregar os dados da empresa', async (req, res) => {
	const filial = numeroPositivo(req.params.filial);
	if (!filial || !(await filiais.liberada(req, filial))) return res.status(404).json({ message: 'Empresa não encontrada ou não liberada para você.' });
	res.json(await consulta.empresa(filial, { req, transacaoAtual: numeroPositivo(req.query.transacao) }));
});

/** GET /mdfe/cadastro/municipios?uf=PR — cidades da UF. */
module.exports.municipios = rota('cadastrar MDF-e', 'carregar as cidades', async (req, res) => {
	res.json(await consulta.municipios(req.query.uf));
});

/** GET /mdfe/cadastro/documento?filial=&tipo=NFE|CTE&codigo= — documento próprio para referenciar (valor, peso, produto). */
module.exports.documento = rota('cadastrar MDF-e', 'carregar o documento', async (req, res) => {
	const filial = numeroPositivo(req.query.filial);
	const codigo = Number(helper.verificarDecodificarPk(req.query.codigo || '')) || 0;
	const tipo = String(req.query.tipo || '').toUpperCase();
	if (!filial || !(await filiais.liberada(req, filial))) return res.status(404).json({ message: 'Empresa não encontrada ou não liberada para você.' });
	if (!codigo || !['NFE', 'CTE'].includes(tipo)) return res.status(422).json({ message: 'Informe o tipo (NFE ou CTE) e o código do documento.' });
	res.json(await consulta.documento({ filial, tipo, codigo }));
});

/** GET /mdfe/cadastro/veiculo/:codigo?filial= — dados do veículo para a tração ou o reboque. */
module.exports.veiculo = rota('cadastrar MDF-e', 'carregar o veículo', async (req, res) => {
	const codigo = Number(helper.verificarDecodificarPk(req.params.codigo || '')) || 0;
	if (!codigo) return res.status(404).json({ message: 'Veículo não encontrado.' });
	const filial = numeroPositivo(req.query.filial);
	const [emp] = filial ? await b.consultar(`SELECT TRIM(CNPJ) cnpj FROM ${b.PRI()}.empresas WHERE FILIAL = :filial`, { filial }) : [];
	res.json(await consulta.veiculo(codigo, { cnpjEmpresa: emp ? emp.cnpj : '' }));
});

/** GET /mdfe/cadastro/condutor/:codigo — nome e CPF do colaborador. */
module.exports.condutor = rota('cadastrar MDF-e', 'carregar o condutor', async (req, res) => {
	const codigo = Number(helper.verificarDecodificarPk(req.params.codigo || '')) || 0;
	if (!codigo) return res.status(404).json({ message: 'Colaborador não encontrado.' });
	res.json(await consulta.condutor(codigo));
});

/** GET /mdfe/:id/edicao — MDF-e no formato do formulário (com `editavel`). */
module.exports.edicao = rota('alterar MDF-e', 'carregar o MDF-e', async (req, res) => {
	res.json(await consulta.paraEdicao(req.params.id, { filialLiberada: filialLiberadaDe(req) }));
});

async function lerParaLog(codigo, req) {
	try {
		const m = await consulta.paraEdicao(codigo, { filialLiberada: async () => true });
		const [emp] = (await consulta.empresas(` AND e.FILIAL = ${Number(m.filial) || 0}`)) || [];
		return { m, resumo: cadastro.auditoria.resumo(m, { empresa: emp ? emp.texto : '' }) };
	} catch (erro) {
		console.error('MDF-e (cadastro): erro ao ler para o log:', erro.message);
		return { m: null, resumo: null };
	}
}

// Códigos que a tela recebe das buscas (seguradora, documento, condutor) podem vir codificados
function decodificarCorpo(body) {
	const real = (v) => Number(helper.verificarDecodificarPk(v === undefined || v === null ? '' : String(v))) || 0;
	const lista = (v, mapear) => (Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? mapear(x) : x)) : v);
	return {
		...body,
		seguros: lista(body.seguros, (s) => ({ ...s, seguradora: real(s.seguradora) })),
		documentos: lista(body.documentos, (d) => ({ ...d, codigo: real(d.codigo) })),
		condutores: lista(body.condutores, (c) => ({ ...c, codigo: real(c.codigo) })),
		vendedor: real(body.vendedor),
	};
}

async function gravar(req, res, id) {
	const antes = id ? await lerParaLog(id, req) : null;
	const r = await gravacao.salvar(decodificarCorpo(req.body || {}), { req, filialLiberada: filialLiberadaDe(req), id });
	const depois = await lerParaLog(r.codigo, req);
	if (depois.resumo) {
		await auditoria.registrar(req, {
			tabela: 'cad_mdfe', entidade: 'MDF-e', registroId: r.codigo, acao: id ? 'A' : 'I',
			descricao: `${depois.m.serie_texto} nº ${r.numero}`,
			antes: antes && antes.resumo ? antes.resumo : undefined, depois: depois.resumo, rotulos: cadastro.auditoria.ROTULOS,
		});
	}
	res.status(id ? 200 : 201).json({
		codigo: r.codigo, numero: r.numero,
		message: `MDF-e nº ${r.numero} ${id ? 'alterado' : 'gravado'}. Transmita pelo MaestriaTech desktop (Gerenciador de Documentos Fiscais - MDF-e).`,
	});
}

/** POST /mdfe — inclui o MDF-e (não transmite). */
module.exports.create = rota('cadastrar MDF-e', 'gravar o MDF-e', (req, res) => gravar(req, res, null));

/** PUT /mdfe/:id — altera o MDF-e não transmitido ou rejeitado, sem protocolo. */
module.exports.update = rota('alterar MDF-e', 'alterar o MDF-e', (req, res) => gravar(req, res, req.params.id));
