const precoVenda = require('../../precos/venda');
const caixa = require('../../financeiro/caixa_balcao');
const cartao = require('../../financeiro/baixa/cartao');
const baixa = require('../../financeiro/baixa');
const notaSaida = require('../nota_saida');
const { ErroEstoque } = require('../../estoque/erro');
const regrasNota = require('../nota_saida/regras');
const dadosNota = require('../nota_saida/dados');
const documentos = require('../../../utils/documentos');
const c = require('../conferencia/comum');
const pix = require('./pix');
const regras = require('./regras');
const ctx = require('./contexto');
const estacao = require('./estacao');
const autorizacao = require('./autorizacao');
const fiscal = require('./fiscal');
const contingencia = require('./contingencia');
const nextop = require('./nextop');
const lotes = require('./lotes');

/*
 * Venda do SAX PDV (POST /pdv/vendas): grava direto no faturamento pela nota de saída (decisão 1), com o perfil da
 * Venda rápida (permissões 020, séries 65/não fiscal), e na mesma transação: as parcelas do pagamento, a baixa dos
 * títulos à vista no caixa aberto do operador (serviço único de baixa), os dados do consumidor da NFC-e, as
 * autorizações usadas e a linha em principal.pdv_venda. A chave da venda (UUID da estação) torna a gravação
 * idempotente: reenviar devolve a venda já gravada (o SAX PDV reenvia depois de queda de rede).
 *
 * NFC-e (etapa 4): depois de gravar, a NFC-e é emitida pelo SysNF (fiscal.js) e o resultado vem em `nfce`; a falha
 * da emissão não desfaz a venda. O reenvio da mesma chave tenta de novo a NFC-e ainda não autorizada.
 */

const ROTULO_MODELOS = 'de NFC-e (65) ou não fiscal';

const duplicada = (e) => /Duplicate entry|ER_DUP_ENTRY|1062/i.test(String((e && (e.original && e.original.message)) || (e && e.message) || ''));

/** Venda já gravada com a chave (idempotência). */
async function existente(chave, t = null, { emitirNfce = false } = {}) {
	let l;
	try {
		l = await c.primeira(`SELECT V.ID, V.CHAVE, V.FATURAMENTO_ID, V.TOTAL, V.SITUACAO, N.NUMERO_NF, N.SERIE, TRIM(S.NOME) SERIE_NOME, TRIM(S.MODELO) MODELO
			FROM ${c.PRI()}.pdv_venda V LEFT JOIN ${c.PRI()}.cad_nf N ON N.CODIGO = V.FATURAMENTO_ID LEFT JOIN ${c.PRI()}.series S ON S.CODIGO = N.SERIE
			WHERE V.CHAVE = :chave`, { chave }, t);
	} catch (e) {
		if (c.tabelaNaoExiste(e)) throw new regras.ErroPdv(503, 'sem_script', 'Esta base ainda não tem as tabelas do MaestriaTech PDV. Peça ao suporte para aplicar o script do banco (script_pdv.sql).');
		throw e;
	}
	if (!l) return null;
	const nfce = emitirNfce && c.texto(l.MODELO) === '65' && c.texto(l.SITUACAO) === 'GRAVADA' ? await fiscal.emitir(Number(l.FATURAMENTO_ID)) : null;
	return {
		chave: l.CHAVE, nota: Number(l.FATURAMENTO_ID), numero: Number(l.NUMERO_NF), serie: { codigo: Number(l.SERIE), nome: c.texto(l.SERIE_NOME), modelo: c.texto(l.MODELO) },
		total: regras.r2(l.TOTAL), situacao: c.texto(l.SITUACAO), emitir_nfce: c.texto(l.MODELO) === '65', repetida: true,
		...(nfce ? { nfce } : {}),
	};
}

/** Erro da nota de saída ou da rotina de estoque → erro do PDV (código estável para a tela). */
function traduzir(e) {
	if (e instanceof ErroEstoque) return new regras.ErroPdv(e.status || 422, 'estoque_recusado', e.message, { erros: (e.problemas || []).map((p) => (p && p.motivo) || p).filter(Boolean) });
	if (!(e instanceof notaSaida.ErroNotaSaida)) return e;
	const extra = e.extra || {};
	if (e.status === 403 && extra.permissao) {
		const codigo = extra.permissao.codigo;
		return new regras.ErroPdv(403, regras.AUTORIZAVEIS[codigo] ? 'precisa_autorizacao' : 'sem_permissao', e.message, { permissao: codigo, permissao_nome: extra.permissao.nome, erros: e.erros });
	}
	return new regras.ErroPdv(e.status || 422, 'nota_recusada', e.message, { erros: e.erros });
}

/** Precisa da permissão ou da senha do supervisor (autorizações da venda). */
async function exigir(req, liberadas, codigo, acao) {
	if (liberadas.has(codigo) || (await c.temPermissao(req, codigo))) return;
	const nome = await c.nomePermissao(codigo);
	throw new regras.ErroPdv(403, regras.AUTORIZAVEIS[codigo] ? 'precisa_autorizacao' : 'sem_permissao',
		`Sem permissão para ${acao}. ${regras.AUTORIZAVEIS[codigo] ? 'Peça a senha do supervisor ou a' : 'Peça a'} liberação em Cadastros > Colaboradores > Configurar Permissões > ${nome} (${codigo}).`,
		{ permissao: codigo });
}

/** Grava os dados do consumidor da NFC-e (CPF/nome digitados no PDV). */
async function gravarConsumidor(t, nota, v) {
	if (!v.cpf && !v.nomeConsumidor) return;
	await c.executar(`INSERT INTO ${c.PRI()}.dados_cliente_nfce (FATUR, NOME_CLIENTE, CPF, CEP, ENDERECO, NUMERO, COMPLEMENTO, BAIRRO, LOCALIDADE, ESTADO, COD_CIDADE_IBGE, SINCRONIZADO)
		VALUES (:nota, :nome, :cpf, '', '', '', '', '', '', '', 0, 0)
		ON DUPLICATE KEY UPDATE NOME_CLIENTE = VALUES(NOME_CLIENTE), CPF = VALUES(CPF)`,
	{ nota, nome: c.cortar(v.nomeConsumidor, 80), cpf: v.cpf ? documentos.formatar(v.cpf) : '' }, t);
}

/**
 * POST /pdv/vendas — corpo: { empresa, chave, cliente?, cpf?, nome?, vendedor?, itens: [{ produto, quantidade,
 * valor_unitario, desconto, unidade_id, multiplicado, lotes }], desconto_geral, total, pagamentos: { dinheiro, pix (valor ou { valor, cobrancas }),
 * cartoes: [{ cartao, valor, parcelas, doc, autorizacao }], prazo }, autorizacoes: [token], offline, vendida_em, caixa_sessao,
 * nfce: { numero, chave, xml, dh_cont } (NFC-e em contingência, etapa 7b), nfce_offline_ate (venda online: último número usado offline) }.
 */
async function gravar(req, corpo = {}) {
	const filial = c.inteiro(corpo.empresa || corpo.filial);
	await ctx.exigirAcesso(req, filial);
	const v = regras.normalizarVenda(corpo);
	const nomeEstacao = c.estacao(req).estacao;
	req.origemAuditoria = 'SAX_PDV';
	req.computadorAuditoria = c.cortar(`MaestriaTech PDV ${nomeEstacao}`, 30);

	const ja = await existente(v.chave, null, { emitirNfce: true });
	if (ja) return ja;

	// Estação, série, transação e caixa
	const est = await estacao.daMaquina(req, filial);
	if (!est) throw new regras.ErroPdv(422, 'estacao_nao_configurada', 'Esta estação ainda não foi configurada (F12 > Configurar estação).');
	if (!est.ativa) throw new regras.ErroPdv(422, 'estacao_inativa', 'Esta estação está inativa.');
	const serie = ctx.serieDaEstacao(est);
	if (!serie) throw new regras.ErroPdv(422, 'estacao_nao_configurada', 'A estação não tem a série do documento que emite (F12 > Configurar estação).');
	if (est.documento !== 'NFCE' && estacao.MODELOS_FISCAIS.includes(serie.modelo)) throw new regras.ErroPdv(422, 'estacao_nao_configurada', `A série ${serie.nome} da estação é fiscal: escolha uma série não fiscal (F12 > Configurar estação).`);
	const emp = await ctx.empresa(filial);
	const par = await ctx.parametrosSistema();
	const tr = await ctx.transacao(filial, est.transacao && est.transacao.codigo);
	if (!tr) throw new regras.ErroPdv(422, 'sem_transacao', 'A empresa não tem transação de saída para o terminal de caixa (Cadastros > Transações).');
	const sessao = await caixa.abertaDoUsuario(null, req.userId);
	if (!sessao) throw new regras.ErroPdv(422, 'caixa_fechado', 'Abra o caixa para vender (F12 > Abrir caixa).');
	if (est.caixa && Number(sessao.caixa) !== est.caixa.codigo) {
		throw new regras.ErroPdv(422, 'caixa_de_outra_estacao', `O caixa aberto (${sessao.caixa_nome}) não é o desta estação (${est.caixa.nome}). Feche-o e abra o caixa da estação.`);
	}
	if (v.offline && !(emp.venda_offline && est.venda_offline)) throw new regras.ErroPdv(422, 'offline_desligado', 'A venda offline não está ligada para esta empresa ou estação.');
	let ambienteNfce = null;
	if (v.nfce && est.documento !== 'NFCE') throw new regras.ErroPdv(422, 'campos_invalidos', 'Esta estação não emite NFC-e: a venda offline não leva NFC-e em contingência.');
	if (v.offline) {
		// Etapa 7a: venda feita sem conexão e enviada depois. Etapa 7b: na estação de NFC-e, com a NFC-e em contingência
		if (est.documento === 'NFCE') {
			if (!v.nfce) throw new regras.ErroPdv(422, 'offline_nfce', 'A venda offline desta estação precisa da NFC-e emitida em contingência.');
			if (!(await fiscal.emiteNfce(filial))) throw new regras.ErroPdv(422, 'sem_sysnf', fiscal.MSG_SEM_SYSNF);
			const s = await c.primeira(`SELECT SERIE FROM ${c.PRI()}.series WHERE CODIGO = :s`, { s: serie.codigo });
			const emitente = await c.primeira(`SELECT CNPJ FROM ${c.PRI()}.empresas WHERE FILIAL = :f`, { f: filial });
			const param = await c.primeira(`SELECT AMBIENTE FROM ${c.PRI()}.param_nfe WHERE FILIAL = :f LIMIT 1`, { f: filial });
			ambienteNfce = param && Number(param.AMBIENTE) === 1 ? 1 : 2;
			contingencia.conferirNfce(v.nfce, { cnpj: emitente && emitente.CNPJ, serieNumero: Number(String((s && s.SERIE) || '').replace(/\D/g, '')) || 0, total: v.total, ambiente: ambienteNfce });
		}
		if (v.caixaSessao && v.caixaSessao !== Number(sessao.id)) {
			throw new regras.ErroPdv(422, 'caixa_trocado', `A venda offline foi feita na sessão de caixa ${v.caixaSessao}, que não é a aberta agora (${sessao.id}). Procure o supervisor: a venda está guardada nesta estação.`);
		}
		if (v.vendidaEm > c.agoraSql(new Date(Date.now() + 10 * 60000))) throw new regras.ErroPdv(422, 'campos_invalidos', `A data da venda offline (${v.vendidaEm}) está no futuro: confira o relógio desta estação.`);
	}

	// Autorizações (lidas agora, usadas na transação) e permissões
	const lidas = autorizacao.ler(req, v.autorizacoes);
	const liberadas = new Set(lidas.keys());
	// Vendedor obrigatório (VENDEDOR_PRINC = V): escolher o vendedor não é "trocar"
	if (par.vendedor_principal === 'V') liberadas.add('020.13');

	// Cliente e consumidor
	const clienteCodigo = v.cliente || emp.cliente_padrao;
	if (!clienteCodigo) throw new regras.ErroPdv(422, 'sem_cliente', 'A empresa não tem cliente padrão: escolha o cliente da venda.');
	const cli = await ctx.cliente(clienteCodigo);
	if (!cli || !cli.ativo) throw new regras.ErroPdv(422, 'cliente_invalido', `O cliente ${clienteCodigo} não existe ou está inativo.`);
	if (v.cpf && !documentos.valido(v.cpf)) throw new regras.ErroPdv(422, 'cpf_invalido', 'CPF/CNPJ do consumidor inválido.');
	if (par.vendedor_principal === 'V' && !v.vendedor) throw new regras.ErroPdv(422, 'sem_vendedor', 'Escolha o vendedor da venda.');

	// Itens: valor unitário diferente do preço exige 020.02; desconto, 020.08; multiplicador, a regra da empresa
	const tabela = cli.tabela || Number(tr.TAB_PRECOS) || 0;
	const unidades = new Map((await c.consultar(`SELECT CODIGO, PRODUTO, ITEM FROM ${c.PUB()}.unid_prod WHERE PRODUTO IN (:p)`, { p: [...new Set(v.itens.map((i) => i.produto))] }))
		.map((u) => [Number(u.CODIGO), { produto: Number(u.PRODUTO), item: Number(u.ITEM) }]));
	for (const it of v.itens) {
		const u = it.unidadeId ? unidades.get(it.unidadeId) : null;
		if (it.unidadeId && (!u || u.produto !== it.produto)) throw new regras.ErroPdv(422, 'campos_invalidos', `Item ${it.numero}: a unidade ${it.unidadeId} não é do produto ${it.produto}.`);
		it.itemUnid = u ? u.item : undefined;
	}
	const precos = await precoVenda.carregar({
		filial, cliente: cli.codigo, forma: cli.forma, tabela,
		produtos: v.itens.map((it) => ({ produto: it.produto, tabela, itemUnid: it.itemUnid })),
	});
	// Venda offline: vale o preço cobrado (o da carga da estação); a diferença para o preço de agora fica no log
	const precosDiferentes = [];
	for (const it of v.itens) {
		const r = precos.produto({ produto: it.produto, tabela, itemUnid: it.itemUnid });
		if (v.offline) {
			if (Math.abs(it.unitario - regras.r2(r.unitario)) > regras.TOL) precosDiferentes.push({ numero: it.numero, produto: it.produto, cobrado: it.unitario, atual: regras.r2(r.unitario) });
			if (it.desconto > 0) await exigir(req, liberadas, '020.08', 'dar desconto no item');
			continue;
		}
		if (Math.abs(it.unitario - regras.r2(r.unitario)) > regras.TOL) await exigir(req, liberadas, '020.02', 'alterar o valor unitário');
		if (it.desconto > 0) await exigir(req, liberadas, '020.08', 'dar desconto no item');
		// Preço mínimo (a nota confere de novo): aqui para a tela poder pedir a senha do supervisor (020.03)
		const liquido = it.quantidade > 0 ? (it.unitario * it.quantidade - it.desconto) / it.quantidade : 0;
		if (!r.sem_preco && Number(r.minimo_unitario) > 0 && liquido < Number(r.minimo_unitario) - regras.TOL) {
			await exigir(req, liberadas, '020.03', `vender abaixo do preço mínimo (item ${it.numero}: mínimo ${regras.moeda(r.minimo_unitario)})`);
		}
		if (it.multiplicado) {
			if (emp.itens_multiplos_modo === 'N') throw new regras.ErroPdv(422, 'multiplicador_desligado', 'A empresa não aceita o multiplicador (N*código) na Venda rápida.');
			if (emp.itens_multiplos_modo === 'P') await exigir(req, liberadas, '020.12', 'multiplicar itens');
			if (emp.itens_multiplos > 0 && it.quantidade > emp.itens_multiplos) throw new regras.ErroPdv(422, 'multiplicador_maximo', `Não é permitida a multiplicação maior que ${emp.itens_multiplos}.`);
		}
	}
	if (v.descontoGeral > 0) await exigir(req, liberadas, '020.08', 'dar desconto na venda');

	// Pagamento (conferido pelo total da estação; o total da nota calculado é conferido de novo nas parcelas)
	if (v.total === undefined) throw new regras.ErroPdv(422, 'campos_invalidos', 'Informe o total da venda.');
	const pagamento = regras.conferirPagamento(v.pagamentos, v.total);
	if (v.offline && pagamento.prazo > 0) throw new regras.ErroPdv(422, 'offline_prazo', 'Venda a prazo não é feita sem conexão.');
	// PIX com QR (etapa 5): as cobranças pagas/confirmadas geradas em POST /pdv/pix; conferidas e travadas ao gravar
	const pixInformado = v.pagamentos && v.pagamentos.pix && typeof v.pagamentos.pix === 'object' ? v.pagamentos.pix : {};
	const cobrancasPix = pagamento.pix > 0 && Array.isArray(pixInformado.cobrancas) ? pixInformado.cobrancas : [];
	if (pagamento.pix > 0 && !emp.conta_pix && !cobrancasPix.length) throw new regras.ErroPdv(422, 'sem_conta_pix', 'A empresa não tem a conta padrão do PIX (Empresas > Parâmetros).');
	const cartoesLidos = [];
	for (const x of pagamento.cartoes) {
		const l = await cartao.ler(null, x.cartao);
		if (!l || c.texto(l.ativo).toUpperCase() === 'N') throw new regras.ErroPdv(422, 'cartao_invalido', `O cartão ${x.cartao} não existe ou está inativo.`);
		if (Number(l.filial) && Number(l.filial) !== filial) throw new regras.ErroPdv(422, 'cartao_invalido', `O cartão ${l.nome} é de outra empresa.`);
		cartoesLidos.push(l);
	}
	const tipos = { ...(await ctx.tiposRecebimento(filial, par.tipo_pgto_filial)), cliente: cli.tipo_recebimento };
	const formaReg = pagamento.prazo > 0 ? await dadosNota.forma(cli.forma) : null;
	let parcelasGeradas = [];

	const perfil = {
		// A série da estação: NFC-e (65) ou a não fiscal configurada (qualquer modelo que não seja NF-e, NFC-e ou NFS-e)
		modelos: est.documento === 'NFCE' ? { 65: 'NFC-e' } : { [serie.modelo || '01']: 'não fiscal' }, rotuloModelos: ROTULO_MODELOS,
		permissoes: regras.PERMISSOES_NOTA, liberadas, dataEmissaoLivre: v.offline, transacaoDaEstacao: true, entidade: 'Venda rápida (MaestriaTech PDV)',
		// NFC-e em contingência (etapa 7b): o número dado pela estação, que já está no documento entregue ao consumidor
		...(v.nfce ? { numeroFixo: v.nfce.numero } : {}),
		colunasCabecalho: { COD_CAIXA: Number(sessao.id), SIT_SEPAR: emp.separacao_automatica ? 'I' : 'N' },
		colunasItem: (p) => (emp.separacao_automatica ? { QTDE_SEPARADA: c.arred(p.quantidade * ((p.unid && p.unid.fatorQtde) || 1)) } : {}),
		parcelas: async ({ total, c: cn }) => {
			regras.conferirTotal(total, v.total);
			const prazoParcelas = formaReg ? regrasNota.parcelasDaForma({ total: pagamento.prazo, forma: formaReg, base: cn.dataEmissao, tipo: tipos.cliente }) : [];
			parcelasGeradas = regras.montarParcelas({
				pagamento, hoje: cn.dataEmissao, tipos, prazoParcelas,
				tipoCartao: (x) => (c.texto(cartoesLidos[pagamento.cartoes.indexOf(x)].tipo) === 'D' ? tipos.debito : tipos.credito),
			});
			return parcelasGeradas;
		},
	};

	const notaCorpo = {
		filial, transacao: Number(tr.CODIGO), serie: serie.codigo, destinatario: { tipo: 'C', codigo: cli.codigo },
		produtos: v.itens.map((it) => ({
			produto: it.produto, quantidade: it.quantidade, valor_unitario: it.unitario, desconto: it.desconto,
			...(it.unidadeId ? { unidade_id: it.unidadeId } : {}), ...(it.lotes ? { lotes: it.lotes } : {}),
		})),
		desconto_geral: v.descontoGeral, vendedores: v.vendedor ? [v.vendedor] : null, consumidor_final: 'S', presenca: 1,
		observacoes: `Venda rápida (MaestriaTech PDV ${nomeEstacao})${v.offline ? ' - emitida offline' : ''}`,
		...(v.offline && v.vendidaEm ? { data_emissao: v.vendidaEm.slice(0, 10) } : {}),
	};

	const aoGravar = async (t, { nota, numero, total, titulos, hoje }) => {
		if (v.itens.some((it) => it.lotes && it.lotes.length)) await lotes.conferirNaVenda(t, nota);
		const autorizadores = await autorizacao.consumir(t, lidas);
		// Log do desktop (tabela log): quem autorizou o quê nesta venda, como a liberação por senha na Venda rápida
		if (autorizadores.length) {
			const operador = await c.apelidoDe(req.userId, t);
			for (const a of autorizadores) {
				await c.logDesktop(t, req, operador, '5', `MaestriaTech PDV: ${a.permissao} (${regras.AUTORIZAVEIS[a.permissao]}) AUTORIZADO POR ${a.apelido} NA VENDA ${serie.nome}-${numero}`);
			}
		}
		if (v.offline) {
			const operador = await c.apelidoDe(req.userId, t);
			const [d, h] = v.vendidaEm.split(' ');
			await c.logDesktop(t, req, operador, '5', `MaestriaTech PDV: VENDA OFFLINE ${serie.nome}-${numero} FEITA EM ${d.split('-').reverse().join('/')} ${h.slice(0, 5)} E ENVIADA AO VOLTAR A CONEXAO (${nomeEstacao})`);
			if (v.nfce) {
				const [dc, hc] = v.nfce.dhCont.split(' ');
				await c.logDesktop(t, req, operador, '5', `MaestriaTech PDV: NFC-E ${numero} EMITIDA EM CONTINGENCIA OFFLINE (CONTINGENCIA DESDE ${dc.split('-').reverse().join('/')} ${hc.slice(0, 5)}) CHAVE ${v.nfce.chave}`);
			}
			for (const x of precosDiferentes) {
				await c.logDesktop(t, req, operador, '5', `MaestriaTech PDV: VENDA OFFLINE ${serie.nome}-${numero} ITEM ${x.numero} PRODUTO ${x.produto} COBRADO R$ ${c.decimalBr(x.cobrado)} (PRECO ATUAL R$ ${c.decimalBr(x.atual)})`);
			}
		}
		await gravarConsumidor(t, nota, v);
		if (v.nfce) await contingencia.gravarNaNota(t, nota, v.nfce, ambienteNfce);
		// Baixa dos títulos à vista no caixa aberto (dinheiro com troco, PIX e cartões), pelo serviço único de baixa
		const especies = new Map(parcelasGeradas.map((p) => [p.parcela, p.especie]));
		const avista = titulos.filter((x) => !x.responsavel && especies.get(x.parcela) && especies.get(x.parcela) !== 'prazo');
		const pixCob = cobrancasPix.length ? await pix.conferirParaVenda(t, { ids: cobrancasPix, estacao: est.id, valor: pagamento.pix }) : null;
		const contaPix = (pixCob && pixCob.conta) || emp.conta_pix;
		if (pagamento.pix > 0 && !contaPix) throw new regras.ErroPdv(422, 'sem_conta_pix', 'A empresa não tem a conta padrão do PIX (Empresas > Parâmetros).');
		let baixaFeita = null;
		if (avista.length) {
			baixaFeita = await baixa.receber.baixar({
				titulos: avista.map((x) => ({ codigo: x.codigo })), data: hoje.data,
				historico: `Venda rápida ${serie.nome}-${numero} (MaestriaTech PDV ${nomeEstacao})`, troco: pagamento.troco,
				formas: {
					dinheiro: pagamento.dinheiro, pix: pagamento.pix > 0 ? { valor: pagamento.pix, conta: contaPix } : undefined,
					cartoes: pagamento.cartoes.map((x) => ({ cartao: x.cartao, valor: x.valor, parcelas: x.parcelas, doc: x.doc, autorizacao: x.autorizacao })),
				},
			}, { usuario: Number(req.userId), permissoes: null, transaction: t });
		}
		if (pixCob) {
			const tituloPix = avista.find((x) => especies.get(x.parcela) === 'pix');
			await pix.ligarVenda(t, pixCob.ids, { chave: v.chave, nota, titulo: tituloPix ? tituloPix.codigo : null });
		}
		const formas = {
			dinheiro: pagamento.dinheiro, troco: pagamento.troco, pix: pagamento.pix, pix_cobrancas: pixCob ? pixCob.ids : undefined, prazo: pagamento.prazo, forma_prazo: formaReg ? c.texto(formaReg.DESCRICAO) || null : null,
			cartoes: pagamento.cartoes.map((x, i) => ({ cartao: x.cartao, nome: c.texto(cartoesLidos[i].nome), tipo: c.texto(cartoesLidos[i].tipo) === 'D' ? 'debito' : 'credito', valor: x.valor, parcelas: x.parcelas || 1 })),
		};
		await c.executar(`INSERT INTO ${c.PRI()}.pdv_venda (CHAVE, ESTACAO_ID, FILIAL, USUARIO_ID, CAIXA_SESSAO_ID, FATURAMENTO_ID, ORIGEM, SITUACAO, TOTAL, PAGAMENTOS, VENDIDA_EM, RECEBIDA_EM)
			VALUES (:chave, :estacao, :filial, :usuario, :sessao, :nota, :origem, 'GRAVADA', :total, :pagamentos, :vendida, NOW())`, {
			chave: v.chave, estacao: est.id, filial, usuario: Number(req.userId) || 0, sessao: Number(sessao.id), nota, origem: v.offline ? 'OFFLINE' : 'ONLINE',
			total, pagamentos: JSON.stringify(formas), vendida: v.vendidaEm ? v.vendidaEm.replace('T', ' ') : c.agoraSql(),
		}, t);
		await c.executar(`UPDATE ${c.PRI()}.pdv_estacao SET ULTIMO_CONTATO = NOW() WHERE ID = :id`, { id: est.id }, t);
		const avisoNextop = v.cupomNextop ? await nextop.ligarVenda(t, { serie: serie.codigo, cupom: v.cupomNextop, nota, usuario: Number(req.userId) || 0 }) : null;
		return { autorizadores, baixa: baixaFeita ? { grupo: baixaFeita.grupo || baixaFeita.cod_baixa || null } : null, avisoNextop };
	};

	// Venda online logo depois da contingência: os números que a estação usou sem conexão ficam reservados
	if (!v.offline && est.documento === 'NFCE' && v.nfceOfflineAte > 0) await contingencia.reservarNumeros(serie.codigo, v.nfceOfflineAte);

	let r;
	try {
		r = await notaSaida.gravar(notaCorpo, { req, perfil, aoGravar });
	} catch (e) {
		// A mesma venda chegou duas vezes ao mesmo tempo: vale a que gravou primeiro
		if (duplicada(e)) {
			const outra = await existente(v.chave, null, { emitirNfce: true });
			if (outra) return outra;
		}
		if (e instanceof baixa.ErroBaixa) throw new regras.ErroPdv(e.status || 422, 'baixa_recusada', `O recebimento não foi aceito: ${e.message}`, { erros: e.detalhes || [e.message] });
		throw traduzir(e);
	}
	const extra = r.extra || {};
	const nfce = r.serie.modelo === '65' ? await fiscal.emitir(r.nota) : null;
	return {
		chave: v.chave, nota: r.nota, numero: r.numero, serie: { codigo: r.serie.codigo, nome: r.serie.nome, modelo: r.serie.modelo },
		total: r.total, troco: pagamento.troco, titulos: r.titulos, emitir_nfce: r.serie.modelo === '65',
		autorizado_por: extra.autorizadores || [], avisos: [...(r.avisos || []), ...(extra.avisoNextop ? [extra.avisoNextop] : [])], repetida: false, ...(nfce ? { nfce } : {}),
		...(v.cupomNextop ? { cupom_nextop: v.cupomNextop } : {}),
	};
}

module.exports = { gravar, existente, traduzir };
