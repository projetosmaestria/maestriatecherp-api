const c = require('./comum');
const ctx = require('./contexto');
const ped = require('./pedidos');
const trava = require('./trava');
const autorizacao = require('./autorizacao');
const movimento = require('../movimento_pro_orca');

/*
 * Abertura do pedido para conferir (itens 32-47 do plano; ORCAMENTOS.pas ppSepararProdutosComLeitorClick e
 * repositorio_separacao.dart abrirPedido): recusas do pedido, um operador por pedido (trava + separação no celular +
 * GET_LOCK das estações antigas), sessão em xlog.separacao_sessao, início da separação e, com carrinho, o início da
 * conferência no histórico do carrinho e dos movimentos do celular — numa transação. Devolve tudo o que a bipagem
 * precisa (itens, códigos do fabricante/original/outro, referências da grade e embalagens): a leitura aceita não
 * consulta a API (decisão 11).
 *
 * Conferência às cegas (empresa_parametros.conferencia_cega = S): a abertura não devolve as quantidades já separadas
 * (o conferente conta do zero; o total lido substitui o separado na gravação). O servidor guarda as quantidades reais
 * na trava para conferir a concorrência.
 */

/** Texto legível das observações (regras/observacoes.dart limparObservacao). */
function limparObservacao(v) {
	if (v === null || v === undefined) return '';
	const linhas = String(v).replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').map((l) => l.replace(/\s+$/, ''));
	const saida = [];
	for (const l of linhas) {
		if (!l.trim() && (!saida.length || !saida[saida.length - 1].trim())) continue;
		saida.push(l);
	}
	while (saida.length && !saida[saida.length - 1].trim()) saida.pop();
	const r = saida.join('\n').trim();
	return /[0-9A-Za-zÀ-ÿ]/.test(r) ? r : '';
}
function observacoesDoPedido(cab) {
	const l = [];
	const o1 = limparObservacao(cab.OBSERVACOES);
	const o2 = limparObservacao(cab.OBSERVACOES2);
	const ent = limparObservacao(cab.INFO_ENTREGA);
	if (o1) l.push({ titulo: 'Observação (1)', texto: o1 });
	if (o2 && o2 !== o1) l.push({ titulo: 'Observação (2)', texto: o2 });
	if (ent) l.push({ titulo: 'Informações de entrega', texto: ent });
	return l;
}

/** Recusa do pedido para a conferência (mensagens do SAX Separação). */
function recusaPedido(cab, pedido, empresa) {
	const tipo = c.texto(cab.TIPO);
	const sit = c.texto(cab.SITUACAO);
	if (tipo === '5') return `O pedido ${pedido} é uma devolução. Nesta etapa a aplicação separa só pedidos de venda; separe a devolução no MaestriaTech desktop.`;
	if (tipo === '4') return `O número ${pedido} é um contrato. Esta aplicação separa só pedidos de venda.`;
	if (!['1', '2', '3'].includes(tipo)) return `O número ${pedido} não é um pedido de venda.`;
	if (sit === 'CA') return `O pedido ${pedido} está cancelado.`;
	if (sit === 'FI' || sit === 'BM') return `O pedido ${pedido} já está faturado/baixado.`;
	if (!ped.SITUACOES[sit]) return `O número ${pedido} ainda é um orçamento (não aprovado). Aprove o pedido antes de separar.`;
	const filial = Number(cab.FILIAL) || 0;
	if (filial !== empresa.filial) return `O pedido ${pedido} é da empresa ${filial}; esta estação separa os pedidos da empresa ${empresa.filial} - ${empresa.nome}.`;
	return null;
}

async function cabecalho(pedido, t = null) {
	return c.primeira(`SELECT o.CODIGO, o.TIPO, o.SITUACAO, o.SIT_SEPAR, o.SETOR, o.FILIAL, o.CLIENTE, o.STATUS, o.OBSERVACOES, o.OBSERVACOES2, o.INFO_ENTREGA,
			COALESCE(cl.NOME, '') AS CLIENTE_NOME, COALESCE(st.DESCRICAO, '') AS STATUS_NOME
		FROM ${c.PRI()}.cad_orca o LEFT JOIN ${c.PUB()}.cad_clie cl ON cl.CODIGO = o.CLIENTE
		LEFT JOIN ${c.PUB()}.cad_status st ON st.CODIGO = o.STATUS WHERE o.CODIGO = :p`, { p: pedido }, t);
}

/** Itens a conferir (APROVADO A/C/G/P; no faturado parcial só os que têm saldo ou algo separado). */
async function carregarItens(pedido, situacao, t = null) {
	const l = await c.consultar(`SELECT PD.SEQUENCIA, PD.PRODUTO, PD.UNIDADE, PD.FATOR_QTDE, PD.QUANTIDADE, PD.QTDE_SEPARADA, PD.QTDE_MOV, PD.QTDE_FATURADA,
			CP.NUM_FABRICANTE, CP.NUM_ORIGINAL, CP.OUTRO_COD, CP.DESCRICAO, CP.CONTR_LOTE_SERIE, CP.ATIVO
		FROM ${c.PRI()}.pro_orca PD LEFT JOIN ${c.PUB()}.cad_prod CP ON CP.CODIGO = PD.PRODUTO
		WHERE PD.ORCAMENTO = :p AND PD.APROVADO IN ('A', 'C', 'G', 'P')${situacao === 'FP' ? ' AND (PD.QTDE_MOV < PD.QUANTIDADE OR PD.QTDE_SEPARADA > 0)' : ''}
		ORDER BY PD.SEQUENCIA`, { p: pedido }, t);
	return l.map((r) => ({
		sequencia: Number(r.SEQUENCIA),
		produto: Number(r.PRODUTO) || 0,
		descricao: c.texto(r.DESCRICAO) || '(produto não cadastrado)',
		unidade: c.texto(r.UNIDADE),
		fator: c.n(r.FATOR_QTDE) > 0 ? c.n(r.FATOR_QTDE) : 1,
		quantidade: c.arred(r.QUANTIDADE),
		qtde_mov: c.arred(r.QTDE_MOV),
		qtde_faturada: c.arred(r.QTDE_FATURADA),
		qtde_separada: c.arred(r.QTDE_SEPARADA),
		num_fabricante: r.NUM_FABRICANTE === null || r.NUM_FABRICANTE === undefined ? '' : String(r.NUM_FABRICANTE),
		num_original: r.NUM_ORIGINAL === null || r.NUM_ORIGINAL === undefined ? '' : String(r.NUM_ORIGINAL),
		outro_cod: r.OUTRO_COD === null || r.OUTRO_COD === undefined ? '' : String(r.OUTRO_COD),
		lote_serie: c.texto(r.CONTR_LOTE_SERIE).toUpperCase() === 'S',
		ativo: c.texto(r.ATIVO || 'S').toUpperCase() !== 'N',
	}));
}

/**
 * Nextop na separação com leitor (SeparPedidoComLeitor.pas): com a integração ligada e "enviar a separação de pedidos"
 * (INTEGRAR_PEDIDO = 'S' com o caixa dos pedidos), o app abre na Nextop um cupom com o número do pedido, envia cada
 * leitura como item (pelo preço do pedido) e fecha o cupom ao gravar. null quando não envia.
 */
async function nextopDaSeparacao(filial, pedido, clienteCod) {
	const nextop = require('../pdv/nextop');
	const p = await nextop.parametro(filial);
	if (!p || !p.ativo || !p.integrar_pedido || !(p.caixa_pedido > 0)) return null;
	const cli = clienteCod > 0 ? await c.primeira(`SELECT TRIM(NOME) NOME, TRIM(CPF) CPF FROM ${c.PUB()}.cad_clie WHERE CODIGO = :c`, { c: clienteCod }) : null;
	const precos = await c.consultar(`SELECT SEQUENCIA, UNITARIO FROM ${c.PRI()}.pro_orca WHERE ORCAMENTO = :p`, { p: pedido });
	return {
		ativo: true, servidor: p.servidor, porta: p.porta, caixa: p.caixa_pedido,
		cliente_documento: c.texto(cli && cli.CPF).replace(/\D/g, ''), cliente_nome: c.texto(cli && cli.NOME),
		precos: Object.fromEntries(precos.map((r) => [Number(r.SEQUENCIA), Math.round(c.n(r.UNITARIO) * 1000000) / 1000000])),
	};
}

/** Referências da grade (cad_prod_referencia.COD_BARRAS) e embalagens (unid_prod.CODIGO_BARRAS) dos produtos. */
async function codigosDosProdutos(produtos, t = null) {
	const lista = [...new Set(produtos.filter((p) => p > 0))];
	const refs = new Map();
	const embs = new Map();
	if (!lista.length) return { refs, embs };
	for (const r of await c.consultar(`SELECT DISTINCT LIG_COD_PRODUTO, COD_BARRAS FROM ${c.PUB()}.cad_prod_referencia WHERE LIG_COD_PRODUTO IN (:lista) AND COD_BARRAS IS NOT NULL AND COD_BARRAS <> ''`, { lista }, t)) {
		const p = Number(r.LIG_COD_PRODUTO);
		if (!refs.has(p)) refs.set(p, []);
		refs.get(p).push(c.texto(r.COD_BARRAS));
	}
	for (const r of await c.consultar(`SELECT PRODUTO, CODIGO_BARRAS, FATOR_QTDE, SIGLA FROM ${c.PUB()}.unid_prod WHERE PRODUTO IN (:lista) AND CODIGO_BARRAS IS NOT NULL AND CODIGO_BARRAS <> ''`, { lista }, t)) {
		const p = Number(r.PRODUTO);
		if (!embs.has(p)) embs.set(p, []);
		embs.get(p).push({ codigo_barras: c.texto(r.CODIGO_BARRAS), fator: c.n(r.FATOR_QTDE) || 1, sigla: c.texto(r.SIGLA) });
	}
	return { refs, embs };
}

/** Item como sai para o SAX Separação (às cegas: sem a quantidade já separada). */
function itemParaApp(i, cods, cega) {
	return {
		sequencia: i.sequencia, produto: i.produto, descricao: i.descricao, unidade: i.unidade, fator: i.fator,
		quantidade: i.quantidade, qtde_mov: i.qtde_mov, qtde_faturada: i.qtde_faturada,
		qtde_separada: cega ? null : i.qtde_separada,
		num_fabricante: i.num_fabricante, num_original: i.num_original, outro_cod: i.outro_cod,
		referencias: cods.refs.get(i.produto) || [], embalagens: cods.embs.get(i.produto) || [],
		lote_serie: i.lote_serie, ativo: i.ativo,
		foto: i.produto > 0 ? `/produto/foto/${i.produto}?largura=400&sem_padrao=1` : null,
	};
}

/** Começo da conferência com carrinho (repositorio_separacao.dart _iniciarConferencia), dentro da transação. */
async function iniciarCarrinho(t, informado, pedido, empresa, usuario) {
	const rot = ped.rotulo(empresa);
	const cx = informado ? await ped.carrinhoParaAbrir(t, informado, empresa) : await ped.carrinhoDoPedido(pedido, empresa, t);
	if (!informado && cx) await c.primeira(`SELECT id FROM ${c.PRI()}.caixa_carrinho WHERE id = :id FOR UPDATE`, { id: cx.id }, t);
	const recusa = ped.recusaCarrinho(cx, { codigoLido: c.texto(informado) || (cx && cx.codigo) || '', empresa: empresa.filial, rotulo: rot,
		apelidoUsuario: cx && cx.usuario_atual_id ? await c.apelidoDe(cx.usuario_atual_id, t) : null });
	if (recusa) throw new c.ErroConferencia(422, 'recusado', recusa);
	if (ped.temPedido(cx) && cx.pedido_atual_id !== pedido) {
		throw new c.ErroConferencia(422, 'recusado', `O ${rot.toLowerCase()} ${ped.descricao(cx)} é do pedido ${cx.pedido_atual_id}. Leia o ${rot.toLowerCase()} de novo.`);
	}
	const historicoId = await c.inserir(`INSERT INTO ${c.PRI()}.caixa_carrinho_historico (caixa_id, empresa_id, usuario_id, pedido_id, data_inicio, data_fim, status, observacao, data_cadastro)
		VALUES (:caixa, :empresa, :usuario, :pedido, NOW(), NULL, 'INICIADO', :obs, NOW())`, {
		caixa: cx.id, empresa: cx.empresa_id, usuario: usuario.codigo, pedido,
		obs: `Conferência iniciada no MaestriaTech Separação pelo usuário ID ${usuario.codigo} (${usuario.apelido}) para o pedido #${pedido}`,
	}, t);
	const movs = await c.consultar(`SELECT ID, SEQUENCIA FROM ${c.PRI()}.movimento_pro_orca WHERE ORCAMENTO_ID = :p AND CAIXA_ID = :cx AND SITUACAO = 'A' ORDER BY ID FOR UPDATE`, { p: pedido, cx: cx.id }, t);
	const sequencia = movs.length ? Number(movs[0].SEQUENCIA) || 1 : 1;
	await historicoSeparacao(t, pedido, sequencia, usuario.codigo, 'INICIO_CONFERENCIA_SAX_SEPARACAO', 'A', 'A',
		`Conferência iniciada no MaestriaTech Separação. ${rot}: ${cx.nome} (ID: ${cx.id}), Usuário ID: ${usuario.codigo}`);
	return { id: cx.id, codigo: cx.codigo, nome: cx.nome, historico_id: historicoId, sequencia, movimentos: movs.map((m) => Number(m.ID)) };
}

function historicoSeparacao(t, pedido, sequencia, usuarioId, acao, anterior, nova, descricao) {
	return c.executar(`INSERT INTO ${c.PRI()}.movimento_pro_orca_hist (ORCAMENTO_ID, SEQUENCIA, USUARIO_ID, ACAO, SITUACAO_ANTERIOR, SITUACAO_NOVA, DESCRICAO, DATA_REGISTRO)
		VALUES (:pedido, :seq, :usuario, :acao, :anterior, :nova, :descricao, NOW())`, { pedido, seq: sequencia, usuario: usuarioId, acao, anterior, nova, descricao }, t);
}

/** POST /conferencia/sessoes */
async function abrir(req, corpo = {}) {
	c.marcarOrigem(req);
	await c.exigirPermissao(req, '019.35', 'separar e conferir pedidos com leitor no MaestriaTech Separação');
	const empresa = await ctx.empresaLiberada(req, corpo.empresa);
	const { estacao, versao } = c.estacao(req);
	const usuario = { codigo: Number(req.userId) || 0, apelido: await c.apelidoDe(req.userId) };

	let pedido = c.inteiro(corpo.pedido);
	let carrinhoInformado = c.texto(corpo.carrinho) || null;
	if (!pedido && carrinhoInformado) pedido = (await ped.localizarPeloCodigo(carrinhoInformado, empresa)).pedido;
	if (pedido <= 0) throw new c.ErroConferencia(422, 'campos_invalidos', 'Informe o pedido ou o carrinho.');
	if (!empresa.com_carrinho) carrinhoInformado = null;

	// Recusas antes de abrir a transação (repetidas dentro dela com o pedido travado)
	const cab0 = await cabecalho(pedido);
	if (!cab0) {
		const compra = await c.primeira(`SELECT CODIGO FROM ${c.PRI()}.cad_comp WHERE CODIGO = :p`, { p: pedido });
		throw new c.ErroConferencia(compra ? 422 : 404, compra ? 'recusado' : 'nao_encontrado', compra
			? `O número ${pedido} não é de um pedido de venda (existe um pedido de compra com esse número). Esta aplicação separa só pedidos de venda; a separação de pedido de compra continua no MaestriaTech desktop.`
			: `Pedido ${pedido} não encontrado.`);
	}
	const recusa0 = recusaPedido(cab0, pedido, empresa);
	if (recusa0) throw new c.ErroConferencia(422, 'recusado', recusa0);

	// Fora dos status disponíveis: na lista normal, 422 fora_dos_status (o SAX Separação oferece o F4); no F4
	// (somente_status = false), exige a 580.04 do operador ou a autorização na hora.
	const status = Number(cab0.STATUS) || 0;
	const disponiveis = await ctx.statusDisponiveis(empresa.filial);
	// Aberto pelo carrinho (separado no celular e aguardando conferência): como no SAX Separação antigo, não confere status
	const foraDosStatus = !carrinhoInformado && disponiveis.length > 0 && !disponiveis.includes(status);
	const somenteStatus = corpo.somente_status === undefined ? true : c.marcado(corpo.somente_status);
	let usaAutorizacao = false;
	if (foraDosStatus) {
		const nomeSt = c.texto(cab0.STATUS_NOME);
		if (somenteStatus) {
			throw new c.ErroConferencia(422, 'fora_dos_status', `O pedido ${pedido} está no status ${status}${nomeSt ? ` - ${nomeSt}` : ''}, que não está entre os status disponíveis para conferência desta empresa. Tecle F4 para mostrar todos os pedidos e abrir assim mesmo (exige a permissão 580.04 ou a autorização de quem a tem).`, { status, status_nome: nomeSt });
		}
		if (!(await c.temPermissao(req, '580.04'))) {
			if (!corpo.autorizacao) {
				const e = await c.erroPermissao('580.04', `abrir o pedido ${pedido}, que está fora dos status disponíveis para conferência`);
				e.dados.autorizavel = true;
				throw e;
			}
			usaAutorizacao = true;
		}
	}

	const t = await c.transacao();
	let resposta;
	try {
		// Trava a linha do pedido (sem JOIN: o FOR UPDATE travaria também o cliente e o status)
		await c.primeira(`SELECT CODIGO FROM ${c.PRI()}.cad_orca WHERE CODIGO = :p FOR UPDATE`, { p: pedido }, t);
		const cab = await cabecalho(pedido, t);
		const recusa = cab ? recusaPedido(cab, pedido, empresa) : `O pedido ${pedido} não existe mais.`;
		if (recusa) throw new c.ErroConferencia(422, 'recusado', recusa);

		// Um operador por pedido: separação em andamento no celular (de qualquer usuário) e estação com a versão antiga
		const noApp = await movimento.separacaoNoAplicativo(t, pedido, 0);
		if (noApp) {
			throw new c.ErroConferencia(409, 'em_uso', `O pedido ${pedido} está sendo separado no aplicativo de celular por ${noApp.nome}${noApp.desde ? ` desde ${movimento.dataHoraBr(noApp.desde)}` : ''}. A conferência começa depois que a separação for encerrada no aplicativo.`,
				{ origem: 'APLICATIVO', por: noApp.nome, usuario_id: noApp.usuario_id, estacao: '', desde: noApp.desde ? c.agoraSql(noApp.desde) : null });
		}
		const [lock] = await c.consultar('SELECT IS_USED_LOCK(:nome) AS conexao', { nome: `${ped.lockAntigo()}${pedido}` }, t).catch(() => [null]);
		if (lock && lock.conexao) {
			const s = await c.primeira(`SELECT APELIDO, ESTACAO, INICIO FROM ${c.XLOG()}.separacao_sessao WHERE ORCAMENTO = :p AND RESULTADO = 'A' ORDER BY ID DESC LIMIT 1`, { p: pedido }, t).catch(() => null);
			throw new c.ErroConferencia(409, 'em_uso', s
				? `O pedido ${pedido} já está sendo separado por ${c.texto(s.APELIDO)}${c.texto(s.ESTACAO) ? ` na estação ${c.texto(s.ESTACAO)}` : ''} (MaestriaTech Separação, versão antiga).`
				: `O pedido ${pedido} já está aberto para separação em outra estação (MaestriaTech Separação, versão antiga).`,
			{ origem: 'SAX_SEPARACAO_ANTIGO', por: s ? c.texto(s.APELIDO) : '', estacao: s ? c.texto(s.ESTACAO) : '', desde: s ? c.dataSql(s.INICIO) : null });
		}
		// Trava válida de outra estação: 409 já aqui, antes de gravar a sessão
		const atual = await trava.doPedido(pedido, t);
		if (atual && atual.valida && !(atual.usuario_id === usuario.codigo && estacao && atual.estacao.toUpperCase() === estacao.toUpperCase())) {
			const q = trava.quem(atual);
			throw new c.ErroConferencia(409, 'em_uso', `O pedido ${pedido} já está em conferência por ${q.por}${q.estacao ? ` na estação ${q.estacao}` : ''}${q.desde ? ` desde ${String(q.desde).slice(11, 16)}` : ''}.`, { origem: 'SAX_SEPARACAO', ...q });
		}

		const situacao = c.texto(cab.SITUACAO);
		const itens = await carregarItens(pedido, situacao, t);
		if (!itens.length) throw new c.ErroConferencia(422, 'recusado', `O pedido ${pedido} não tem itens para separar.`);

		// Setor: o da empresa (SETOR_PADRAO_SEPAR_PED) prevalece, como no desktop; senão o da estação; senão o do pedido
		let codSetor = Number(cab.SETOR) || 0;
		if (empresa.setor_padrao > 0) codSetor = empresa.setor_padrao;
		else if (c.inteiro(corpo.setor_estacao) > 0) codSetor = c.inteiro(corpo.setor_estacao);
		const setor = await ctx.setor(codSetor, t);

		// Sessões "em andamento" que ficaram de uma estação que caiu ou de uma trava vencida
		await c.executar(`UPDATE ${c.XLOG()}.separacao_sessao SET RESULTADO = 'C', FIM = COALESCE(FIM, NOW()) WHERE ORCAMENTO = :p AND RESULTADO = 'A' AND TIPO_PEDIDO = 'V'`, { p: pedido }, t);
		const sessaoId = await c.inserir(`INSERT INTO ${c.XLOG()}.separacao_sessao (ORCAMENTO, TIPO_PEDIDO, EMPRESA_ID, USUARIO_ID, APELIDO, ESTACAO, ORIGEM, VERSAO_APP, INICIO, RESULTADO)
			VALUES (:p, 'V', :empresa, :usuario, :apelido, :estacao, 'SAX_SEPARACAO', :versao, NOW(), 'A')`, {
			p: pedido, empresa: empresa.filial, usuario: usuario.codigo, apelido: c.cortar(usuario.apelido, 20), estacao, versao,
		}, t);

		let autorizador = null;
		if (usaAutorizacao) autorizador = await autorizacao.consumir(t, corpo.autorizacao, { permissao: '580.04', usuarioId: usuario.codigo, sessaoId, pedido });

		await c.executar(`UPDATE ${c.PRI()}.cad_orca SET DATA_INICIO_SEPARACAO = NOW() WHERE CODIGO = :p`, { p: pedido }, t);
		const carrinho = empresa.com_carrinho ? await iniciarCarrinho(t, carrinhoInformado, pedido, empresa, usuario) : null;

		const dados = {
			filial: empresa.filial, situacao, status, cliente: Number(cab.CLIENTE) || 0,
			nova_separacao: c.texto(cab.SIT_SEPAR) === 'N', sit_separ_inicial: c.texto(cab.SIT_SEPAR),
			setor, cega: empresa.conferencia_cega, carrinho, leituras: 0, ocorrencias: 0,
			itens: itens.map((i) => ({ s: i.sequencia, p: i.produto, d: i.descricao.slice(0, 80), u: i.unidade, f: i.fator, q: i.quantidade, m: i.qtde_mov, sep: i.qtde_separada, ls: i.lote_serie ? 1 : 0 })),
		};
		const { chave, anterior } = await trava.pegar(t, { pedido, sessaoId, usuarioId: usuario.codigo, apelido: usuario.apelido, estacao, empresa: empresa.filial, dados });
		if (anterior && anterior.dados && anterior.dados.carrinho && anterior.dados.carrinho.historico_id) {
			await c.executar(`UPDATE ${c.PRI()}.caixa_carrinho_historico SET data_fim = NOW(), status = 'CANCELADO', observacao = :obs WHERE id = :id AND data_fim IS NULL`, {
				id: anterior.dados.carrinho.historico_id, obs: `Conferência interrompida no MaestriaTech Separação (sem sinal da estação ${anterior.estacao || ''} por mais de ${c.VALIDADE_S / 60} minutos); reaberta pelo usuário ID ${usuario.codigo}. Nada foi gravado.`,
			}, t);
		}

		await c.logDesktop(t, req, usuario.apelido, '5', carrinho
			? `ABRIU A CONFERENCIA DA SEPARACAO DO PEDIDO ${pedido} COM LEITOR (MaestriaTech Separação) - ${ped.rotulo(empresa).toUpperCase()} ${carrinho.codigo}`
			: `ABRIU A SEPARACAO DE PRODUTOS DO PEDIDO COM LEITOR ${pedido} (MaestriaTech Separação)`);
		if (foraDosStatus && !somenteStatus) {
			await c.logDesktop(t, req, usuario.apelido, '5', `MaestriaTech Separação: PEDIDO ${pedido} ABERTO FORA DOS STATUS DISPONÍVEIS PARA CONFERÊNCIA (STATUS ${status}; 580.04${autorizador && autorizador.codigo !== usuario.codigo ? `, autorizado por ${autorizador.apelido}` : ''})`);
		}
		await t.commit();

		const cods = await codigosDosProdutos(itens.map((i) => i.produto));
		const clienteCod = Number(cab.CLIENTE) || 0;
		const outros = clienteCod > 0 ? await ped.listar(empresa.filial, { todos: !somenteStatus, cliente: clienteCod, excluir: pedido }) : [];
		resposta = {
			sessao_id: sessaoId,
			trava: { chave, sinal_s: c.SINAL_S, validade_s: c.VALIDADE_S },
			retomada: !!(anterior && anterior.valida),
			cega: empresa.conferencia_cega,
			pedido: {
				codigo: pedido, situacao, situacao_texto: ped.SITUACOES[situacao] || situacao, sit_separ: c.texto(cab.SIT_SEPAR),
				nova_separacao: dados.nova_separacao, cliente: c.texto(cab.CLIENTE_NOME), cliente_codigo: clienteCod,
				status, status_nome: c.texto(cab.STATUS_NOME), fora_dos_status: foraDosStatus,
				observacoes: observacoesDoPedido(cab), outros_pedidos: outros,
			},
			itens: itens.map((i) => itemParaApp(i, cods, empresa.conferencia_cega)),
			setor,
			setor_fixo: empresa.setor_padrao > 0,
			carrinho: carrinho ? { id: carrinho.id, codigo: carrinho.codigo, nome: carrinho.nome, movimentos: carrinho.movimentos.length } : null,
			caixas_padrao: await ctx.caixasPadrao(req, empresa.filial),
			autorizado_por: autorizador ? autorizador.apelido : null,
			nextop: await nextopDaSeparacao(empresa.filial, pedido, clienteCod).catch(() => null),
		};
	} catch (e) {
		await t.rollback().catch(() => {});
		throw e;
	}
	return resposta;
}

module.exports = { abrir, nextopDaSeparacao, carregarItens, codigosDosProdutos, recusaPedido, limparObservacao, observacoesDoPedido, historicoSeparacao, cabecalho };
