const filiais = require('../../utils/filiais_usuario');
const { criarTela } = require('../vendas/rota_tela');
const servico = require('../../services/integracao/mercos');

/*
 * Venda e Faturamento > Integração Mercos (SAX desktop: _Shared/integracoes/mercos): só a parte HTTP. As regras ficam em
 * services/integracao/mercos.
 *
 *   GET /mercos/produtos                         empresas com a integração ativa (sem consultar a Mercos)
 *   GET /mercos/produtos?consultar=S&empresa=&produto=   produtos da Mercos cadastrados ou não no SAX
 * Permissão: 433.11 (o desktop não conferia nenhuma nesta tela). Só as empresas liberadas ao usuário.
 */

const { PERMISSOES, NOMES_PERMISSOES } = servico.tabelas;
const tela = criarTela({
	nome: 'Integração Mercos',
	caminho: 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; 433 - Integrações MaestriaTech',
	permissoes: { acessar: PERMISSOES.mercos },
	nomes: NOMES_PERMISSOES,
	usuarioDaTela: async (codigo, pode) => ({ codigo: Number(codigo) || 0, pode }),
	acessar: 'usar a Integração Mercos',
});

const contexto = async (req) => ({ filiaisEmpresa: await filiais.condicao(req, 'e.FILIAL') });
const api = servico.criarCliente();
const AVISO_SEM_EMPRESA = 'Nenhuma empresa liberada para você tem a Integração Mercos ativa (Parâmetros da Integração Mercos).';

module.exports.produtos = tela.rota('consultar os produtos na Mercos', {}, async (req, res) => {
	const ctx = await contexto(req);
	const empresas = (await servico.empresas.ativas(ctx)).map(servico.empresas.paraTela);
	if (!empresas.length) return res.json({ empresas, cadastrados: [], nao_cadastrados: [], aviso: AVISO_SEM_EMPRESA });
	if (req.query.consultar !== 'S') return res.json({ empresas, cadastrados: [], nao_cadastrados: [] });
	return res.json({ empresas, ...(await servico.produtos.consultar(req.query, ctx, api)) });
});
