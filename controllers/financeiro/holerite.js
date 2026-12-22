const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const holerite = require('../../services/financeiro/holerite');
const { ErroBaixa, moeda } = require('../../services/financeiro/baixa/banco');
const { ErroTexto } = require('../../services/parametro/textos_empresa');

/*
 * Financeiro > Gestão de pessoal > Holerites: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria).
 * As regras ficam em services/financeiro/holerite/.
 *
 *   GET    /holerite                         listagem (texto, competência, funcionário, situação, filtro avançado)
 *   GET    /holerite/filtros                 catálogo do filtro avançado
 *   GET    /holerite/opcoes                  permissões, situações e o que o formulário do pagamento precisa
 *   GET    /holerite/funcionario/:id         nome, salário, CPF e o fornecedor com o mesmo CPF
 *   GET    /holerite/irrf                    IRRF da base pela tabela vigente no ano da competência
 *   GET    /holerite/lote                    holerites da competência sem pagamento, para o lote
 *   POST   /holerite/lote                    gera os pagamentos do lote
 *   GET    /holerite/importacao/opcoes       sistemas de folha com layout e o que o usuário pode fazer
 *   POST   /holerite/importacao/previa       lê o arquivo da folha e mostra o que entra e o que fica de fora (não grava)
 *   POST   /holerite/importacao              importa, tudo ou nada; 409 se algo mudou desde a prévia
 *   GET    /holerite/:id                     holerite com os vencimentos/descontos e o pagamento
 *   GET    /holerite/:id/impressao           recibo de pagamento com o texto configurado na empresa (?empresa=)
 *   POST   /holerite                         inclui
 *   PUT    /holerite/:id                     altera (sem pagamento gerado)
 *   DELETE /holerite/:id                     exclui (com o título em aberto, se confirmar)
 *   GET    /holerite/:id/pagamento           sugestões do pagamento
 *   POST   /holerite/:id/pagamento           gera o pagamento
 *   DELETE /holerite/:id/pagamento           estorna o pagamento
 *   GET    /holerite/:id/importacao          holerites da importação de planilha deste
 *   DELETE /holerite/:id/importacao          estorna a importação
 *
 * Permissões do item 138 (Pagamentos > Holerites > 138 - Cadastro), como no desktop: consulta 138.01 (o menu confere),
 * Novo 138.02, Alterar 138.03, Excluir 138.04, Gerar o pagamento (um ou em lote) 138.07 e Estornar pagamento 138.08.
 * A importação da folha, que o desktop também deixava livre, cadastra holerites: pede a 138.02 e, para substituir os que
 * já existem, a 138.04. O estorno da importação da planilha, que o desktop deixava livre, exclui holerites: pede a 138.04.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Pagamentos &gt; Holerites &gt; 138 - Cadastro';
const PERMISSAO = {
	consultar: { codigo: '138.01', funcao: 'Acessar (138.01)', acao: 'consultar os holerites' },
	novo: { codigo: '138.02', funcao: 'Novo (138.02)', acao: 'cadastrar holerites' },
	alterar: { codigo: '138.03', funcao: 'Alterar (138.03)', acao: 'alterar holerites' },
	excluir: { codigo: '138.04', funcao: 'Excluir (138.04)', acao: 'excluir holerites' },
	importacao: { codigo: '138.04', funcao: 'Excluir (138.04)', acao: 'estornar a importação de holerites (ela exclui os holerites da planilha)' },
	importar: { codigo: '138.02', funcao: 'Novo (138.02)', acao: 'importar holerites' },
	substituir: { codigo: '138.04', funcao: 'Excluir (138.04)', acao: 'substituir holerites na importação (ela exclui os importados antes)' },
	gerar: { codigo: '138.07', funcao: 'Gerar o pagamento (138.07)', acao: 'gerar o pagamento de holerites' },
	estornar: { codigo: '138.08', funcao: 'Estornar pagamento (138.08)', acao: 'estornar o pagamento de holerites' },
};

const aviso = (p) => `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${p.funcao}</small>`;

async function exigir(req, res, p) {
	if (await helper.verificarPermissao(p.codigo, req.userId)) return true;
	res.status(403).json({ message: aviso(p), permissao: p.codigo });
	return false;
}

const pk = (v) => helper.verificarCodificarPk(v);
const id = (v) => Number(helper.verificarDecodificarPk(v)) || 0;

/** Holerite para a resposta: código codificado (numero = código para exibir). */
const saida = (h) => (h ? { ...h, codigo: pk(h.numero) } : h);

function erro(res, e, contexto) {
	if (e instanceof holerite.ErroHolerite || e instanceof ErroBaixa) {
		const d = e.detalhes || {};
		return res.status(e.status || 422).json({ message: e.message, ...(Array.isArray(d) ? { erros: d } : d) });
	}
	console.error(`Holerites - erro ao ${contexto}:`, e);
	return res.status(500).json({ message: `Não foi possível ${contexto} agora.` });
}

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'holerites',
	entidade: 'Holerite',
	rotulos: {
		funcionario: 'Funcionário', competencia: 'Competência', salario_base: 'Salário base', inss: 'INSS', fgts: 'FGTS', fgts_mes: 'FGTS do mês',
		base_irrf: 'Base do IRRF', valor_irrf: 'Valor do IRRF', faixa_irrf: 'Faixa do IRRF', somar_salario_base: 'Somar salário base',
		total_vencimentos: 'Total de vencimentos', total_descontos: 'Total de descontos', observacao: 'Observação', itens: 'Vencimentos/descontos',
		titulo: 'Título a pagar',
	},
};
const paraLog = (h) => (h ? {
	funcionario: `${h.funcionario} - ${h.funcionario_nome}`, competencia: h.competencia, salario_base: moeda(h.salario_base), inss: moeda(h.inss),
	fgts: moeda(h.fgts), fgts_mes: moeda(h.fgts_mes), base_irrf: moeda(h.base_irrf), valor_irrf: moeda(h.valor_irrf), faixa_irrf: h.faixa_irrf,
	somar_salario_base: h.somar_salario_base === 'S' ? 'Sim' : 'Não', total_vencimentos: moeda(h.total_vencimentos),
	total_descontos: moeda(h.total_descontos), observacao: h.observacao, titulo: h.titulo || '',
	itens: (h.itens || []).map((i) => `${i.evento} ${i.descricao}: ${moeda(i.vencimento || i.desconto)}${i.desconto ? ' (desconto)' : ''}`).join('; '),
} : null);
const descricaoLog = (h) => `${h.numero} - ${h.funcionario_nome} (${h.competencia})`;

/** Corpo do cadastro com os códigos das buscas decodificados. */
const corpoCadastro = (body = {}) => ({
	...body,
	funcionario: id(body.funcionario),
	itens: (Array.isArray(body.itens) ? body.itens : []).map((i) => ({ ...i, evento: id(i && i.evento) })),
});
/** Corpo do pagamento com os códigos das buscas decodificados. */
const corpoPagamento = (body = {}) => ({
	...body,
	fornecedor: id(body.fornecedor), plano: id(body.plano), centro: id(body.centro), empresa: Number(body.empresa) || 0,
	serie: Number(body.serie) || 0, tipo_pagamento: Number(body.tipo_pagamento) || 0,
	holerites: (Array.isArray(body.holerites) ? body.holerites : []).map(id),
});
const contexto = (req) => ({ usuario: Number(req.userId) || 0, empresaLiberada: (f) => filiais.liberada(req, f) });

/** GET /holerite */
module.exports.listar = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSAO.consultar))) return;
		const r = await holerite.listar({ ...req.query, funcionario: id(req.query.funcionario) });
		res.json({ ...r, data: r.data.map(saida) });
	} catch (e) { erro(res, e, 'carregar os holerites'); }
};

/** GET /holerite/:id/impressao?empresa= */
module.exports.impressao = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSAO.consultar))) return;
		const empresa = Number(req.query.empresa) || 0;
		if (!empresa || !(await filiais.liberada(req, empresa))) return res.status(422).json({ message: 'Escolha uma empresa liberada para você.' });
		res.json(await holerite.imprimir(id(req.params.id), empresa));
	} catch (e) {
		if (e instanceof ErroTexto) return res.status(e.status).json({ message: e.message });
		erro(res, e, 'imprimir o holerite');
	}
};

/** GET /holerite/filtros */
module.exports.filtros = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSAO.consultar))) return;
		const est = await holerite.estrutura();
		const opcoes = { situacao: holerite.catalogo.OPCOES_SITUACAO };
		const campos = catalogoPublico(holerite.catalogo.campos(est), () => true).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos, atalhos: holerite.catalogo.ATALHOS });
	} catch (e) { erro(res, e, 'carregar os filtros avançados'); }
};

/** GET /holerite/opcoes */
module.exports.opcoes = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSAO.consultar))) return;
		const pode = {};
		const avisos = {};
		for (const chave of ['novo', 'alterar', 'excluir', 'gerar', 'estornar', 'importacao']) {
			pode[chave] = await helper.verificarPermissao(PERMISSAO[chave].codigo, req.userId);
			if (!pode[chave]) avisos[chave] = aviso(PERMISSAO[chave]);
		}
		const pagamento = await holerite.opcoesPagamento(await filiais.permitidas(req));
		res.json({
			permissoes: pode, avisos, situacoes: holerite.SITUACOES, situacoes_pagamento: holerite.catalogo.SITUACOES_PAGAMENTO,
			max_itens: holerite.regras.MAX_ITENS, max_lote: holerite.regras.MAX_LOTE, ...pagamento,
		});
	} catch (e) { erro(res, e, 'abrir a tela de holerites'); }
};

/** GET /holerite/funcionario/:id */
module.exports.funcionario = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSAO.consultar))) return;
		const f = await holerite.funcionario(id(req.params.id));
		res.json({ ...f, id: pk(f.codigo), fornecedor: f.fornecedor ? { ...f.fornecedor, id: pk(f.fornecedor.codigo) } : null });
	} catch (e) { erro(res, e, 'carregar o funcionário'); }
};

/** GET /holerite/irrf?competencia=&base= */
module.exports.irrf = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSAO.consultar))) return;
		res.json(await holerite.irrf(req.query.competencia, req.query.base));
	} catch (e) { erro(res, e, 'calcular o IRRF'); }
};

/** GET /holerite/lote?competencia=&projeto= */
module.exports.lote = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSAO.gerar))) return;
		const r = await holerite.lote({ competencia: req.query.competencia, projeto: id(req.query.projeto) });
		res.json({ ...r, holerites: r.holerites.map((h) => ({ ...h, codigo: pk(h.numero) })) });
	} catch (e) { erro(res, e, 'carregar os holerites do lote'); }
};

/** POST /holerite/lote */
module.exports.gerarLote = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSAO.gerar))) return;
		const r = await holerite.gerarLote(corpoPagamento(req.body), contexto(req));
		const lista = r.gerados.map((g) => ({
			...LOG, registroId: g.holerite, acao: 'A', antes: { titulo: '' }, depois: { titulo: g.titulo },
			descricao: `${g.holerite} - ${g.funcionario_nome} (${r.competencia}): pagamento em lote`,
		}));
		await auditoria.registrarLote(req, lista);
		for (const g of r.gerados) {
			// Mesmos registros do desktop (u_PagtoHoleriteLote.pas) no log do sistema
			await auditoria.logDesktop(req, '1', `CONTA A PAGAR - Cód.: ${g.titulo}, Documento: ${g.documento}, Valor: ${moeda(g.valor)}, PAGAMENTO DE HOLERITE POR LOTE REFERENTE ${r.competencia}, ${g.fornecedor.nome}`);
		}
		res.status(201).json({
			...r, gerados: r.gerados.map((g) => ({ ...g, codigo: pk(g.holerite) })),
			message: `${r.gerados.length} pagamento(s) gerado(s) da competência ${r.competencia}, total de R$ ${moeda(r.total)}.`,
		});
	} catch (e) { erro(res, e, 'gerar os pagamentos do lote'); }
};

/** GET /holerite/:id */
module.exports.ler = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSAO.consultar))) return;
		res.json(saida(await holerite.ler(id(req.params.id))));
	} catch (e) { erro(res, e, 'carregar o holerite'); }
};

/** POST /holerite */
module.exports.incluir = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSAO.novo))) return;
		const { depois } = await holerite.salvar(null, corpoCadastro(req.body));
		await auditoria.registrar(req, { ...LOG, registroId: depois.numero, acao: 'I', depois: paraLog(depois), descricao: descricaoLog(depois) });
		await auditoria.logDesktop(req, '1', `HOLERITE - Código: ${depois.numero}`);
		res.status(201).json({ ...saida(depois), message: `Holerite ${depois.numero} de ${depois.funcionario_nome} cadastrado.` });
	} catch (e) { erro(res, e, 'cadastrar o holerite'); }
};

/** PUT /holerite/:id */
module.exports.alterar = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSAO.alterar))) return;
		const { antes, depois } = await holerite.salvar(id(req.params.id), corpoCadastro(req.body));
		await auditoria.registrar(req, { ...LOG, registroId: depois.numero, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: descricaoLog(depois) });
		await auditoria.logDesktop(req, '2', `HOLERITE - Código: ${depois.numero}`);
		res.json({ ...saida(depois), message: `Holerite ${depois.numero} alterado.` });
	} catch (e) { erro(res, e, 'alterar o holerite'); }
};

/** DELETE /holerite/:id?confirmar=1 */
module.exports.excluir = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSAO.excluir))) return;
		const confirmar = req.query.confirmar === '1' || (req.body && req.body.confirmar === true);
		const { holerite: h, titulo_excluido: titulo } = await holerite.excluir(id(req.params.id), { confirmar });
		await auditoria.registrar(req, { ...LOG, registroId: h.numero, acao: 'E', antes: paraLog(h), descricao: descricaoLog(h) });
		// Mesmo registro do desktop (u_consultaHolerite.pas) no log do sistema
		await auditoria.logDesktop(req, '3', `HOLERITE - Cód.: ${h.numero}, Funcionário: ${h.funcionario} / ${h.funcionario_nome}${titulo ? `, Titulo a pagar: ${titulo}` : ''}`);
		res.json({ message: titulo ? `Holerite ${h.numero} excluído com o título a pagar ${titulo}.` : `Holerite ${h.numero} excluído.` });
	} catch (e) { erro(res, e, 'excluir o holerite'); }
};

/** GET /holerite/:id/pagamento */
module.exports.prepararPagamento = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSAO.gerar))) return;
		const r = await holerite.prepararPagamento(id(req.params.id));
		const f = r.sugestao.fornecedor;
		res.json({ ...r, holerite: saida(r.holerite), sugestao: { ...r.sugestao, fornecedor: f ? { ...f, id: pk(f.codigo) } : null } });
	} catch (e) { erro(res, e, 'preparar o pagamento do holerite'); }
};

/** POST /holerite/:id/pagamento */
module.exports.gerarPagamento = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSAO.gerar))) return;
		const r = await holerite.gerarPagamento(id(req.params.id), corpoPagamento(req.body), contexto(req));
		const h = r.holerite;
		await auditoria.registrar(req, { ...LOG, registroId: h.numero, acao: 'A', antes: { titulo: '' }, depois: { titulo: r.titulo }, descricao: `${descricaoLog(h)}: pagamento gerado` });
		await auditoria.logDesktop(req, '1', `CONTA A PAGAR - Cód.: ${r.titulo}, Documento: ${r.documento}, Fornecedor: ${r.fornecedor.codigo}/${r.fornecedor.nome}, Valor: ${moeda(r.valor)}`);
		await auditoria.logDesktop(req, '2', `HOLERITE (GERAÇÃO DE PAGAMENTO) - Cód.: ${h.numero}`);
		res.status(201).json({ titulo: r.titulo, valor: r.valor, message: `Pagamento gerado: título a pagar ${r.titulo} de R$ ${moeda(r.valor)} para ${r.fornecedor.nome}.` });
	} catch (e) { erro(res, e, 'gerar o pagamento do holerite'); }
};

/** DELETE /holerite/:id/pagamento */
module.exports.estornarPagamento = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSAO.estornar))) return;
		const r = await holerite.estornarPagamento(id(req.params.id));
		const h = r.holerite;
		await auditoria.registrar(req, { ...LOG, registroId: h.numero, acao: 'A', antes: { titulo: r.titulo }, depois: { titulo: '' }, descricao: `${descricaoLog(h)}: pagamento estornado` });
		await auditoria.logDesktop(req, '5', `Estorno pagamento holerite nr.${h.numero}`);
		res.json({ message: r.titulo_excluido ? `Pagamento estornado: o título a pagar ${r.titulo} foi excluído.` : `Pagamento estornado (o título ${r.titulo} já não existia).` });
	} catch (e) { erro(res, e, 'estornar o pagamento do holerite'); }
};

/** GET /holerite/:id/importacao */
module.exports.previaImportacao = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSAO.importacao))) return;
		res.json(await holerite.previaImportacao(id(req.params.id)));
	} catch (e) { erro(res, e, 'carregar a importação da planilha'); }
};

/** DELETE /holerite/:id/importacao */
module.exports.estornarImportacao = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSAO.importacao))) return;
		const r = await holerite.estornarImportacao(id(req.params.id));
		await auditoria.registrarLote(req, r.excluidos.map((x) => ({
			...LOG, registroId: x.numero, acao: 'E', antes: { funcionario: `${x.funcionario} - ${x.funcionario_nome}`, observacao: r.observacao },
			descricao: `${x.numero} - ${x.funcionario_nome}: estorno da importação`,
		})));
		await auditoria.logDesktop(req, '3', `HOLERITE - ESTORNO DA PLANILHA IMPORTAÇÃO: ${r.observacao}`);
		res.json({ ...r, message: `Importação estornada: ${r.excluidos.length} holerite(s) excluído(s).` });
	} catch (e) { erro(res, e, 'estornar a importação da planilha'); }
};

/** Corpo da importação com os colaboradores escolhidos decodificados. */
function pedidoImportacao(req) {
	const body = req.body || {};
	const escolhidos = body.funcionarios && typeof body.funcionarios === 'object' ? body.funcionarios : {};
	const { pedido, problemas } = holerite.regrasImportacao.lerPedido({ ...body, funcionarios: Object.fromEntries(Object.entries(escolhidos).map(([n, c]) => [n, id(c)])) });
	if (problemas.length) throw new holerite.ErroHolerite(422, problemas.join('<br>'), { erros: problemas });
	return pedido;
}

/** Funcionário do arquivo como a tela mostra. */
const pessoaPublica = (p) => ({
	n: p.n, linha: p.linha, nome: p.nome, cpf: p.cpf, registro: p.registro, estado: p.estado, motivo: p.motivo, falta_funcionario: p.falta_funcionario, escolhido: p.escolhido,
	funcionario: p.colaborador ? { codigo: pk(p.colaborador.codigo), numero: p.colaborador.codigo, nome: p.colaborador.nome, ativo: p.colaborador.ativo } : null,
	sugestoes: p.sugestoes.map((s) => ({ codigo: pk(s.codigo), numero: s.codigo, nome: s.nome, ativo: s.ativo })),
	salario_base: p.salario, base_irrf: p.base_irrf, vencimentos: p.vencimentos, descontos: p.descontos, liquido: p.liquido, substitui: p.substitui, itens: p.itens,
});

/** Permissões da importação: 138.02 sempre e 138.04 para substituir. */
async function exigirImportacao(req, res) {
	if (!(await exigir(req, res, PERMISSAO.importar))) return false;
	return (req.body && req.body.existentes) !== 'substituir' || exigir(req, res, PERMISSAO.substituir);
}

/** GET /holerite/importacao/opcoes */
module.exports.opcoesImportacao = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSAO.importar))) return;
		const pode = await helper.verificarPermissao(PERMISSAO.substituir.codigo, req.userId);
		res.json({ ...(await holerite.opcoesImportacao()), aviso_substituir: pode ? '' : aviso(PERMISSAO.substituir) });
	} catch (e) { erro(res, e, 'carregar a importação de holerites'); }
};

/** POST /holerite/importacao/previa */
module.exports.analisarImportacao = async function (req, res) {
	try {
		if (!(await exigirImportacao(req, res))) return;
		const r = await holerite.analisarImportacao(pedidoImportacao(req));
		res.json({ ...r, pessoas: r.pessoas.map(pessoaPublica) });
	} catch (e) { erro(res, e, 'ler o arquivo da folha'); }
};

/** POST /holerite/importacao */
module.exports.importar = async function (req, res) {
	try {
		if (!(await exigirImportacao(req, res))) return;
		const r = await holerite.importar(pedidoImportacao(req), String((req.body && req.body.conferencia) || ''));
		const logs = [
			...r.excluidos.map((h) => ({ ...LOG, registroId: h.numero, acao: 'E', antes: paraLog(h), descricao: `${descricaoLog(h)}: substituído pela importação` })),
			...r.incluidos.map((h) => ({ ...LOG, registroId: h.numero, acao: 'I', depois: paraLog(h), descricao: `${descricaoLog(h)}: importação` })),
		];
		for (let i = 0; i < logs.length; i += 200) await auditoria.registrarLote(req, logs.slice(i, i + 200));
		await auditoria.logDesktop(req, '5', `HOLERITE - ${r.observacao} - ${r.incluidos.length} HOLERITE(S)`);
		res.status(201).json({
			message: `${r.incluidos.length === 1 ? '1 holerite importado' : `${r.incluidos.length} holerites importados`} em ${r.competencia}.${!r.excluidos.length ? '' : r.excluidos.length === 1 ? ' 1 importado antes foi substituído.' : ` ${r.excluidos.length} importados antes foram substituídos.`}`,
			importados: r.incluidos.length, substituidos: r.excluidos.length, competencia: r.competencia, observacao: r.observacao,
		});
	} catch (e) { erro(res, e, 'importar os holerites'); }
};
