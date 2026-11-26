const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { criarTela } = require('../vendas/rota_tela');
const servico = require('../../services/integracao/precode');
const produtoCadastro = require('../compra/produto_cadastro');
const gradeCadastro = require('../geral/grade_cadastro');

/*
 * Venda e Faturamento > Integração Precode (as telas do grupo Integração Precode do desktop): só a parte HTTP. As
 * regras ficam em services/integracao/precode.
 *
 *   GET  /precode/transportadoras?empresa=              transportadoras da Precode e o fornecedor ligado (433.01)
 *   PUT  /precode/transportadoras                       grava os vínculos { empresa, vinculos: [{ precode, fornecedor }] }
 *   GET  /precode/meios_pagamento?empresa=              meios de pagamento e o tipo de recebimento ligado (433.01)
 *   GET  /precode/meios_pagamento/tipos_recebimento     tipos de recebimento da empresa
 *   PUT  /precode/meios_pagamento                       grava os vínculos { empresa, vinculos: [{ meio, tipo }] }
 *   GET  /precode/produtos?empresa=&produto=            produtos da Precode cadastrados ou não no SAX (433.01)
 *   GET  /precode/exportacao?<filtros>                  planilha de produtos para a Precode (009.01)
 *   GET  /precode/importacao/opcoes                     empresas que importam produtos/grades (009.02)
 *   GET  /precode/importacao/consulta?empresa=&codigo=&tipo=   prévia do produto/grade da Precode
 *   POST /precode/importacao                            cadastra o produto/grade { empresa, codigo, tipo, confirmacoes }
 * O desktop só pedia permissão na importação (009.02); a web usa a 433.01 nas telas da integração e a 009.01 para
 * exportar. A grade também exige a 300.02 (conferida pelo cadastro de grades).
 */

const { PERMISSOES, NOMES_PERMISSOES } = servico.tabelas;
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento';
const tela = (permissao, acessar) => criarTela({
	nome: 'Integração Precode', caminho: CAMINHO, permissoes: { acessar: permissao }, nomes: NOMES_PERMISSOES,
	usuarioDaTela: async (codigo, pode) => ({ codigo: Number(codigo) || 0, pode }), acessar,
});
const telaPrecode = tela(PERMISSOES.precode, 'usar a Integração Precode');
const telaExportar = tela(PERMISSOES.exportar, 'exportar produtos');
const telaImportar = tela(PERMISSOES.importar, 'importar produtos da Precode');

/** Cliente da API Precode (só GET). Pode ser trocado nos testes. */
let api = servico.criarCliente();
module.exports.usarCliente = (c) => { api = c; };

const contexto = async (req) => ({ filiaisEmpresa: await filiais.condicao(req, 'e.FILIAL') });

/** Empresas ativas para a tela e a escolhida (a primeira, se nenhuma foi pedida). */
async function empresasDaTela(req, filtro = () => true) {
	const lista = (await servico.empresas.ativas(await contexto(req))).filter(filtro);
	const escolhida = Number(req.query.empresa) || (lista[0] ? Number(lista[0].filial) : 0);
	return { empresas: lista.map(servico.empresas.paraTela), escolhida };
}

const semEmpresa = { linhas: [], empresa: null, aviso: 'Nenhuma empresa com a Integração Precode ativa está liberada para você. A integração é ligada nos parâmetros da empresa.' };

module.exports.transportadoras = telaPrecode.rota('listar as transportadoras', {}, async (req, res) => {
	const { empresas, escolhida } = await empresasDaTela(req);
	if (!escolhida) return res.json({ empresas, ...semEmpresa });
	return res.json({ empresas, ...(await servico.transportadoras.listar(escolhida, await contexto(req), api)) });
});

module.exports.gravarTransportadoras = telaPrecode.rota('gravar os vínculos das transportadoras', {}, async (req, res) => {
	const body = req.body || {};
	const r = await servico.transportadoras.gravar(body.empresa, body.vinculos, await contexto(req));
	const resumo = (l) => l.map((x) => `${x.precode} → ${x.fornecedor}`).join('; ');
	await auditoria.registrar(req, {
		tabela: 'transportadora_precode', entidade: 'Transportadoras Precode', registroId: r.empresa, acao: 'A',
		antes: { vinculos: resumo(r.antes) }, depois: { vinculos: resumo(r.depois) }, rotulos: { vinculos: 'Transportadora Precode → fornecedor' },
		descricao: `Vínculos de transportadoras Precode da empresa ${r.empresa}`,
	});
	return res.json({ message: 'Vínculos das transportadoras gravados.', vinculos: r.depois.length });
});

module.exports.meiosPagamento = telaPrecode.rota('listar os meios de pagamento', {}, async (req, res) => {
	const { empresas, escolhida } = await empresasDaTela(req);
	if (!escolhida) return res.json({ empresas, ...semEmpresa });
	return res.json({ empresas, ...(await servico.meiosPagamento.listar(escolhida, await contexto(req))) });
});

module.exports.tiposRecebimento = telaPrecode.rota('listar os tipos de recebimento', {}, async (req, res) => {
	await servico.empresas.empresa(req.query.empresa, await contexto(req));
	res.json({ data: await servico.meiosPagamento.tiposRecebimento(req.query.empresa) });
});

module.exports.gravarMeiosPagamento = telaPrecode.rota('gravar os vínculos dos meios de pagamento', {}, async (req, res) => {
	const body = req.body || {};
	const r = await servico.meiosPagamento.gravar(body.empresa, body.vinculos, await contexto(req));
	const resumo = (l) => l.map((x) => `${x.meio} → ${x.tipo}`).join('; ');
	await auditoria.registrar(req, {
		tabela: 'meio_pagamento_precode', entidade: 'Meios de pagamento Precode', registroId: r.empresa, acao: 'A',
		antes: { vinculos: resumo(r.antes) }, depois: { vinculos: resumo(r.depois) }, rotulos: { vinculos: 'Meio Precode → tipo de recebimento' },
		descricao: `Vínculos de meios de pagamento Precode da empresa ${r.empresa}`,
	});
	return res.json({ message: 'Vínculos dos meios de pagamento gravados.', vinculos: r.depois.length });
});

module.exports.produtos = telaPrecode.rota('consultar os produtos na Precode', {}, async (req, res) => {
	const { empresas } = await empresasDaTela(req);
	if (!empresas.length) return res.json({ empresas, cadastrados: [], nao_cadastrados: [], aviso: semEmpresa.aviso });
	if (req.query.consultar !== 'S') return res.json({ empresas, cadastrados: [], nao_cadastrados: [] });
	return res.json({ empresas, ...(await servico.produtos.consultar(req.query, await contexto(req), api)) });
});

module.exports.exportacao = telaExportar.rota('exportar os produtos', {}, async (req, res) => {
	res.json(await servico.exportacao.gerar(req.query));
});

module.exports.importacaoOpcoes = telaImportar.rota('carregar a importação', {}, async (req, res) => {
	const { empresas } = await empresasDaTela(req, (e) => e.importar_produto_grade === 'S');
	res.json({ empresas, aviso: empresas.length ? '' : 'Nenhuma empresa liberada para você tem a Integração Precode ativa com "Importar produtos/grades" ligado nos parâmetros da empresa.' });
});

const semInterno = ({ interno, ...resto }) => resto; // eslint-disable-line no-unused-vars

module.exports.importacaoConsulta = telaImportar.rota('consultar o produto na Precode', {}, async (req, res) => {
	const q = req.query;
	res.json(semInterno(await servico.importacao.consultar(q.empresa, q.codigo, q.tipo === 'agrupador' ? 'agrupador' : 'sku', await contexto(req), api)));
});

module.exports.importar = telaImportar.rota('importar o produto da Precode', {}, async (req, res) => {
	const body = req.body || {};
	const confirmacoes = Object.fromEntries(Object.entries(body.confirmacoes || {}).filter(([k, v]) => /^confirmar_\w+$/.test(k) && v === true));
	const r = await servico.importacao.importar(body.empresa, body.codigo, body.tipo === 'agrupador' ? 'agrupador' : 'sku', {
		req, api, ctx: await contexto(req), confirmacoes, rotas: { produto: produtoCadastro.create, grade: gradeCadastro.create },
	});
	if (r.confirmar) return res.status(409).json(r.confirmar);
	await auditoria.logDesktop(req, '1', `IMPORTAÇÃO PRECODE - ${r.tipo === 'grade' ? 'GRADE' : 'PRODUTO'} Cód.: ${r.codigo} (agrupador ${r.agrupador})`);
	return res.status(201).json({ ...r, message: r.tipo === 'grade' ? `Grade ${r.codigo} cadastrada com ${r.produtos.length} produto(s).` : `Produto ${r.codigo} cadastrado.` });
});
