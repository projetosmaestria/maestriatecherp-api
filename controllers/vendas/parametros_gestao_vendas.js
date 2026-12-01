const auditoria = require('../../utils/auditoria');
const { criarTela } = require('./rota_tela');
const servico = require('../../services/vendas/parametros_gestao_vendas');

/*
 * Venda e Faturamento > Gestão de Vendas > Parâmetros (TFRM_CadastroParametrosGestaoVendas do desktop): só a parte HTTP.
 * As regras ficam em services/vendas/parametros_gestao_vendas.js.
 *
 *   GET /parametros_gestao_vendas      os parâmetros gravados (ou os padrões)
 *   PUT /parametros_gestao_vendas      grava (qtde_minima_etiquetas, registrar_contato_venda)
 * Permissão: 709.01 (Parâmetros > Acessar); o desktop não conferia nenhuma ao abrir a tela.
 */

const tela = criarTela({
	nome: 'Parâmetros da Gestão de Vendas',
	caminho: 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; 709 - Parâmetros',
	permissoes: { acessar: '709.01' },
	nomes: { '709.01': 'Acessar' },
	usuarioDaTela: async (codigo, pode) => ({ codigo: Number(codigo) || 0, pode }),
	acessar: 'alterar os parâmetros da Gestão de Vendas',
});

const { CAMPOS } = servico;
const paraLog = (p) => ({ qtde_minima_etiquetas: String(p.qtde_minima_etiquetas), registrar_contato_venda: p.registrar_contato_venda === 'S' ? 'Sim' : 'Não' });
const ROTULOS = Object.fromEntries(Object.entries(CAMPOS).map(([k, c]) => [k, c.rotulo]));

module.exports.ler = tela.rota('carregar os parâmetros', {}, async (req, res) => {
	const p = await servico.ler();
	res.json({ ...p, gravado: Boolean(p.id) });
});

module.exports.gravar = tela.rota('gravar os parâmetros', {}, async (req, res) => {
	const r = await servico.gravar(req.body || {});
	await auditoria.registrar(req, {
		tabela: 'parametros_gestaovendas', entidade: 'Parâmetros da Gestão de Vendas', registroId: r.depois.id, acao: r.antes.id ? 'A' : 'I',
		antes: r.antes.id ? paraLog(r.antes) : {}, depois: paraLog(r.depois), rotulos: ROTULOS, descricao: 'Parâmetros da Gestão de Vendas',
	});
	res.json({ ...r.depois, gravado: true, message: 'Parâmetros gravados.' });
});
