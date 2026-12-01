const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { criarTela } = require('./rota_tela');
const servico = require('../../services/vendas/separacao_faturamento');

/*
 * Venda e Faturamento > Faturamento > Separação de Faturamento (TForm_SeparacaoFatur do desktop): só a parte HTTP.
 * As regras ficam em services/vendas/separacao_faturamento.
 *
 *   GET  /separacao_faturamento/opcoes        empresas, transações, séries, tipos, situações e o período inicial
 *   GET  /separacao_faturamento               lista (texto, produto, empresa, de, ate, tipo, transacao, serie, expedicao, separacao, ordem, offset, limit)
 *   GET  /separacao_faturamento/:id           o faturamento com as abas, os itens e as expedições
 *   PUT  /separacao_faturamento/:id/separacao grava a separação dos itens ({ itens: [{ item, separada }] })
 *   POST /separacao_faturamento/:id/estorno   estorna a situação da expedição
 * Permissão do desktop: 370.01 (a única do grupo 370; o desktop também não pedia outra para separar e estornar).
 * Só os faturamentos das empresas liberadas ao usuário.
 */

const { PERMISSOES, NOMES_PERMISSOES } = servico.tabelas;
const tela = criarTela({
	nome: 'Separação de Faturamento',
	caminho: 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; 370 - Separação de faturamentos',
	permissoes: { acessar: PERMISSOES.acessar },
	nomes: NOMES_PERMISSOES,
	usuarioDaTela: async (codigo, pode) => ({ codigo: Number(codigo) || 0, pode }),
	acessar: 'separar faturamentos',
});

const contexto = async (req) => ({ filiais: await filiais.condicao(req, 'n.FILIAL'), filiaisEmpresa: await filiais.condicao(req, 'e.FILIAL') });
const qtd = (v) => (Number(v) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 6 });

module.exports.opcoes = tela.rota('carregar as opções', {}, async (req, res) => {
	res.json(await servico.consulta.opcoes(await contexto(req)));
});

module.exports.index = tela.rota('consultar os faturamentos', {}, async (req, res) => {
	res.json(await servico.consulta.listar(req.query, await contexto(req)));
});

module.exports.detalhe = tela.rota('carregar o faturamento', {}, async (req, res) => {
	res.json(await servico.consulta.detalhe(req.params.id, await contexto(req)));
});

module.exports.separar = tela.rota('gravar a separação', {}, async (req, res) => {
	const r = await servico.gravacao.separar(req.params.id, (req.body || {}).itens, await contexto(req));
	const f = r.faturamento;
	await auditoria.logDesktop(req, '2', `SEPARAÇÃO DO FATURAMENTO - Fatur.: ${f.faturamento}`);
	if (r.alterados.length || r.situacao !== f.sit_separ) {
		const antes = { situacao: servico.tabelas.SITUACOES_SEPARACAO[f.sit_separ], ...Object.fromEntries(r.alterados.map((a) => [`item_${a.item}`, qtd(a.antes)])) };
		const depois = { situacao: servico.tabelas.SITUACOES_SEPARACAO[r.situacao], ...Object.fromEntries(r.alterados.map((a) => [`item_${a.item}`, qtd(a.qtde_separada)])) };
		const rotulos = { situacao: 'Situação da separação', ...Object.fromEntries(r.alterados.map((a) => [`item_${a.item}`, `Separado no item ${a.item}`])) };
		if (r.expedicoes_removidas.length) { depois.expedicoes = `Retirado das expedições ${r.expedicoes_removidas.join(', ')}`; antes.expedicoes = ''; rotulos.expedicoes = 'Expedições'; }
		await auditoria.registrar(req, {
			tabela: 'cad_nf', entidade: 'Faturamento', registroId: f.id, acao: 'A', antes, depois, rotulos, descricao: `Separação do faturamento ${f.faturamento}`,
		});
	}
	const detalhe = await servico.consulta.detalhe(f.id, await contexto(req));
	return res.json({
		id: f.id, situacao: r.situacao, avisos: r.avisos, expedicoes_removidas: r.expedicoes_removidas, faturamento: detalhe,
		message: `Separação gravada: ${servico.tabelas.SITUACOES_SEPARACAO[r.situacao].toLowerCase()}.`,
	});
});

module.exports.estornar = tela.rota('estornar a situação', {}, async (req, res) => {
	const r = await servico.gravacao.estornar(req.params.id, await contexto(req));
	const f = r.faturamento;
	const lista = r.expedicoes.map((e) => `${e.codigo} (${e.situacao_nome.toLowerCase()})`).join(', ');
	await tela.logsDesktop(req, [`ESTORNO DA SITUAÇÃO DE EXPEDIÇÃO DO FATURAMENTO - Fatur.: ${f.faturamento}`]);
	await auditoria.registrar(req, {
		tabela: 'cad_nf', entidade: 'Faturamento', registroId: f.id, acao: 'A',
		antes: { expedicao: f.sit_exped_nome, separacao: f.sit_separ_nome, expedicoes: lista },
		depois: { expedicao: servico.tabelas.SITUACOES_EXPEDICAO.N, separacao: servico.tabelas.SITUACOES_SEPARACAO[r.situacao], expedicoes: '' },
		rotulos: { expedicao: 'Situação da expedição', separacao: 'Situação da separação', expedicoes: 'Expedições' },
		descricao: `Estorno da situação de expedição do faturamento ${f.faturamento}`,
	});
	return res.json({ id: f.id, situacao: r.situacao, expedicoes: r.expedicoes, message: 'Situação de expedição estornada.' });
});
