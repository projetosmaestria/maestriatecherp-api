const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { criarTela } = require('./rota_tela');
const servico = require('../../services/vendas/pesagem');

/*
 * Venda e Faturamento > Utilitários > Pesagem (Balança) (TfrmPesagem do desktop): só a parte HTTP. As regras ficam em
 * services/vendas/pesagem.
 *
 *   GET    /pesagem/opcoes           empresas, parâmetros (balança, obrigatórios, campos), situações e o que pode
 *   GET    /pesagem                  lista (texto, de, ate, saida_de, saida_ate, situacoes, operador, produto, cliente, contato, avancado, somente_total, ordem, offset, limit)
 *   GET    /pesagem/filtros          campos do filtro avançado, situações e filtros prontos
 *   GET    /pesagem/veiculo          veículo pela placa ou código, a tara de hoje e a pesagem em aberto da placa
 *   GET    /pesagem/contatos         origens/destinos (contatos) do cliente
 *   POST   /pesagem/contatos         cadastra uma origem/destino do cliente (001.06)
 *   GET    /pesagem/buscas/:tipo     buscas do cadastro (veiculo, motorista, cliente, fornecedor, produto, operador)
 *   GET    /pesagem/ticket           modelo do ticket: título, empresa do login, logo sim/não e campos na ordem
 *   GET    /pesagem/:id              a pesagem com os nomes, m³, título do ticket e o que impede excluir
 *   POST   /pesagem                  pesagem nova (entrada, saída ou tara)
 *   PUT    /pesagem/:id              próxima pesagem do registro em aberto, ou alteração dos dados da finalizada
 *   DELETE /pesagem/:id              exclui uma ou várias (1,2,3; tudo ou nada; 203.04), menos a ligada a nota fiscal
 * Permissões do desktop (203 - Pesagem balança rodoviária): 203.01 para a tela (o desktop não conferia nenhuma);
 * 203.02 pesagem manual com balança configurada; 203.03 alterar data/hora da finalizada; 203.04 excluir;
 * 203.05 relatório e 203.06 reimprimir o ticket (conferidas pela tela).
 */

const { PERMISSOES, NOMES_PERMISSOES } = servico.tabelas;
const CAMINHO_CONTATOS = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Clientes &gt; 001 - Cadastro &gt; Marcar Contatos (001.06)';
const tela = criarTela({
	nome: 'Pesagem',
	caminho: 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; 203 - Pesagem balança rodoviária',
	permissoes: {
		acessar: PERMISSOES.pesar, manual: PERMISSOES.manual, alterar_data: PERMISSOES.alterar_data, excluir: PERMISSOES.excluir,
		relatorio: PERMISSOES.relatorio, ticket: PERMISSOES.ticket, contatos: PERMISSOES.contatos,
	},
	nomes: NOMES_PERMISSOES,
	usuarioDaTela: async (codigo, pode) => ({ codigo: Number(codigo) || 0, pode }),
	acessar: 'fazer pesagens',
});

const podeDe = (u) => ({
	manual: Boolean(u.pode.manual), alterar_data: Boolean(u.pode.alterar_data), excluir: Boolean(u.pode.excluir),
	relatorio: Boolean(u.pode.relatorio), ticket: Boolean(u.pode.ticket), contatos: Boolean(u.pode.contatos),
});

/** Empresas liberadas (lista; com todas liberadas, as cadastradas). */
async function empresasLiberadas(req) {
	const lista = await filiais.permitidas(req);
	if (lista !== null) return lista;
	const op = await servico.consulta.opcoes({ filiaisEmpresa: '' });
	return op.empresas.map((e) => e.codigo);
}

const kg = (v) => `${(Number(v) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} kg`;
const ROTULOS = {
	situacao: 'Situação', entrada: 'Entrada', saida: 'Saída', peso_1: 'Peso de entrada', peso_2: 'Peso de saída', peso: 'Peso líquido',
	placa: 'Placa', cavalo: 'Cavalo', motorista: 'Motorista', operador: 'Operador', cliente: 'Cliente', contato: 'Origem/destino',
	transportadora: 'Transportadora', fornecedor: 'Fornecedor', produto: 'Produto', nota: 'Nota', peso_nota: 'Peso da nota', tara_desconto: 'Tara/desconto',
	valor_ticket: 'Valor do ticket', revisao: 'Revisão', traco: 'Traço', temperatura: 'Temperatura', observacao: 'Observação',
};
const dataHora = (d, h) => (d ? `${String(d).slice(0, 10).split('-').reverse().join('/')}${h ? ` ${h}` : ''}` : '');
const nomeDe = (cod, nome) => (cod ? `${cod}${nome ? ` - ${nome}` : ''}` : '');
/** Como o peso foi obtido, no texto do histórico (o banco grava AUTOMATICO/MANUAL). */
const tipoPeso = (t) => (String(t || '').toUpperCase() === 'MANUAL' ? 'manual' : 'automático');
const paraHistorico = (p) => (p ? {
	situacao: p.situacao_nome, entrada: dataHora(p.data_ent, p.hora_ent), saida: dataHora(p.data_sai, p.hora_sai),
	peso_1: `${kg(p.peso_1)} (${tipoPeso(p.tipo_peso_1)})`, peso_2: `${kg(p.peso_2)} (${tipoPeso(p.tipo_peso_2)})`, peso: kg(Math.abs(Number(p.peso) || 0)),
	placa: p.placa, cavalo: p.placa_cavalo, motorista: p.motorista ? nomeDe(p.motorista, p.motorista_nome) : p.motorista_nome, operador: nomeDe(p.operador, p.operador_nome),
	cliente: nomeDe(p.cliente, p.cliente_nome), contato: p.contato_nome, transportadora: nomeDe(p.transportadora, p.transportadora_nome),
	fornecedor: nomeDe(p.fornecedor, p.fornecedor_nome), produto: nomeDe(p.produto, p.produto_nome), nota: p.nota, peso_nota: kg(p.peso_nota),
	tara_desconto: kg(p.tara_desconto), valor_ticket: p.valor_ticket ? `R$ ${p.valor_ticket.toFixed(2).replace('.', ',')}` : '', revisao: p.revisao, traco: p.traco,
	temperatura: p.temperatura ? String(p.temperatura) : '', observacao: p.observacao,
} : {});

module.exports.opcoes = tela.rota('carregar a pesagem', {}, async (req, res, usuario) => {
	const op = await servico.consulta.opcoes({ filiaisEmpresa: await filiais.condicao(req, 'e.FILIAL') });
	res.json({ ...op, usuario: usuario.codigo, usuario_nome: await servico.consulta.nome('operador', usuario.codigo), pode: podeDe(usuario) });
});

module.exports.index = tela.rota('consultar as pesagens', {}, async (req, res) => {
	res.json(await servico.consulta.listar(req.query));
});

module.exports.veiculo = tela.rota('buscar o veículo', {}, async (req, res) => {
	await servico.consulta.exigirTabela();
	res.json(await servico.consulta.veiculo({ placa: req.query.placa, codigo: Number(req.query.codigo) || 0, ignorar: Number(req.query.ignorar) || 0 }));
});

module.exports.contatos = tela.rota('buscar os contatos do cliente', {}, async (req, res) => {
	res.json({ data: await servico.consulta.contatos(req.query.cliente) });
});

module.exports.buscar = tela.rota('buscar', {}, async (req, res) => {
	res.json(await servico.consulta.buscar(req.params.tipo, req.query));
});

module.exports.ticket = tela.rota('carregar o modelo do ticket', {}, async (req, res) => {
	res.json(await servico.consulta.modeloTicket());
});

module.exports.detalhe = tela.rota('carregar a pesagem', {}, async (req, res, usuario) => {
	res.json({ ...(await servico.consulta.detalhe(req.params.id)), pode: podeDe(usuario) });
});

/** Resposta da gravação: a pesagem gravada (para o ticket), o título do ticket e a mensagem. */
async function responderGravacao(req, res, usuario, r, status) {
	const depois = await servico.consulta.detalhe(r.id);
	const acao = r.antes ? 'A' : 'I';
	const etapa = r.antes && r.antes.situacao !== 'ENTRADA_SAIDA' ? ` (${servico.tabelas.SITUACOES[r.antes.proxima_etapa].toLowerCase()})` : '';
	await auditoria.registrar(req, {
		tabela: 'cad_pesagem', entidade: 'Pesagem', registroId: r.id, acao, antes: paraHistorico(r.antes), depois: paraHistorico(depois), rotulos: ROTULOS,
		descricao: r.antes ? `Pesagem ${r.id} alterada${etapa}` : `Pesagem ${r.id} incluída (${depois.situacao_nome.toLowerCase()})`,
	});
	if (r.titulo && r.titulo.novo) {
		await tela.logsDesktop(req, [`CONTA A RECEBER ${r.titulo.codigo} VALOR ${r.titulo.valor.toFixed(2)} RECEBIMENTO GERADO ATRAVES DE PESAGEM/BALANÇA RODOVIARIA`]);
	}
	const msg = r.antes ? (r.antes.situacao === 'ENTRADA_SAIDA' ? 'Pesagem alterada.' : depois.situacao === 'ENTRADA_SAIDA' ? 'Pesagem finalizada.' : 'Pesagem gravada.')
		: depois.situacao === 'ENTRADA_SAIDA' ? 'Pesagem gravada e finalizada.' : `Pesagem de ${depois.situacao_nome.toLowerCase()} gravada.`;
	return res.status(status).json({ id: r.id, pesagem: { ...depois, pode: podeDe(usuario) }, titulo: r.titulo, tara_de: r.plano.tara_de || 0, message: msg });
}

module.exports.novo = tela.rota('gravar a pesagem', {}, async (req, res, usuario) => {
	const r = await servico.gravacao.gravar(null, req.body || {}, usuario, { empresas: await empresasLiberadas(req) });
	return responderGravacao(req, res, usuario, r, 201);
});

module.exports.alterar = tela.rota('gravar a pesagem', {}, async (req, res, usuario) => {
	const r = await servico.gravacao.gravar(req.params.id, req.body || {}, usuario, { empresas: await empresasLiberadas(req) });
	return responderGravacao(req, res, usuario, r, 200);
});

module.exports.excluir = tela.rota('excluir a pesagem', { exige: 'excluir', acao: 'excluir pesagens' }, async (req, res) => {
	const feitas = await servico.gravacao.excluir(req.params.id);
	for (const r of feitas) {
		await auditoria.registrar(req, {
			tabela: 'cad_pesagem', entidade: 'Pesagem', registroId: r.antes.id, acao: 'E', antes: paraHistorico(r.antes), depois: {}, rotulos: ROTULOS,
			descricao: `Pesagem ${r.antes.id} excluída`,
		});
	}
	await tela.logsDesktop(req, feitas.map((r) => `EXCLUSAO DE PESAGEM ${r.antes.id} PLACA ${r.antes.placa || '-'}`));
	return res.json({
		excluido: feitas[0].antes.id, excluidos: feitas.map((r) => r.antes.id), titulo: feitas[0].titulo, titulos: feitas.map((r) => r.titulo).filter(Boolean),
		message: feitas.length === 1 ? 'Pesagem excluída.' : `${feitas.length} pesagens excluídas.`,
	});
});

/** GET /pesagem/filtros: campos do filtro avançado, operadores, situações e filtros prontos. */
module.exports.filtros = tela.rota('carregar os filtros avançados', {}, async (req, res) => {
	res.json(servico.catalogo.publico());
});

/** POST /pesagem/contatos: origem/destino nova do cliente, com a permissão dos contatos de clientes (001.06). */
module.exports.novoContato = tela.rota('cadastrar a origem/destino', {}, async (req, res, usuario) => {
	if (!usuario.pode.contatos) {
		return res.status(403).json({
			message: `Você não tem permissão para alterar os contatos de clientes.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_CONTATOS}</small>`,
			permissao: PERMISSOES.contatos,
		});
	}
	const c = await servico.gravacao.novoContato(req.body || {});
	await auditoria.registrar(req, {
		tabela: 'cad_clie', entidade: 'Cliente', registroId: c.cliente, acao: 'A', antes: { contatos: '' }, depois: { contatos: c.texto }, rotulos: { contatos: 'Contato incluído' },
		descricao: `${c.cliente_nome}: contato ${c.texto} incluído pela pesagem`,
	});
	return res.status(201).json({ codigo: c.codigo, texto: c.texto, message: 'Origem/destino cadastrada.' });
});
