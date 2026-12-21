const c = require('../../conferencia/comum');
const regras = require('../regras');
const brcode = require('./brcode');
const bancos = require('./bancos');

/*
 * PIX com QR Code no SAX PDV (etapa 5, decisões de 19/12/2026): principal.pdv_pix guarda cada QR gerado na estação,
 * antes de a venda existir.
 *
 *   DINAMICO  cobrança imediata (/cob) no banco do tipo de recebimento escolhido em Empresas > Parâmetros da empresa
 *             (empresa_parametros.pdv_pix_tipo_recebimento_id): Sicredi pelos dados PIX_SICREDI_* do tipo (como o
 *             desktop) ou Sicoob, Inter e Itaú pelo convênio de cobrança do tipo. A estação consulta a cada poucos
 *             segundos e a venda grava quando o banco diz que foi pago.
 *   ESTATICO  sem integração (ou com o banco fora do ar): QR montado aqui com a chave PIX da conta (ct_mvto.CHAVE_PIX,
 *             a conta padrão do PIX da empresa) e o valor; o operador confirma ("Recebi o PIX") e fica no log.
 *   MANUAL    sem chave: o PIX segue como antes, sem QR (o operador confere no aplicativo do banco).
 *
 * A venda (venda.js) manda as cobranças em pagamentos.pix.cobrancas: elas precisam estar pagas ou confirmadas, ser
 * desta estação e não ter sido usadas; ao gravar, ficam ligadas à nota e ao título do PIX.
 */

const EXPIRACAO_DINAMICO = Number(process.env.PDV_PIX_EXPIRACAO) || 600;
const INTERVALO_CONSULTA_MS = 2000;
const SITUACOES_PAGAS = ['CONCLUIDA', 'CONFIRMADA_PELO_OPERADOR'];

const FIN = () => `${c.P()}_financeiro`;

async function parametroTipo(filial, t = null) {
	try {
		const r = await c.primeira(`SELECT pdv_pix_tipo_recebimento_id TIPO FROM ${c.PRI()}.empresa_parametros WHERE empresa_id = :filial`, { filial }, t);
		return Number(r && r.TIPO) || 0;
	} catch (e) {
		if (c.colunaNaoExiste(e) || c.tabelaNaoExiste(e)) return 0;
		throw e;
	}
}

async function conta(codigo, t = null) {
	if (!codigo) return null;
	let r;
	try {
		r = await c.primeira(`SELECT CODIGO, TRIM(NOME) NOME, TRIM(IFNULL(CHAVE_PIX, '')) CHAVE_PIX, PIX FROM ${FIN()}.ct_mvto WHERE CODIGO = :codigo`, { codigo }, t);
	} catch (e) {
		if (!c.colunaNaoExiste(e)) throw e;
		r = await c.primeira(`SELECT CODIGO, TRIM(NOME) NOME, '' CHAVE_PIX, PIX FROM ${FIN()}.ct_mvto WHERE CODIGO = :codigo`, { codigo }, t);
	}
	if (!r) return null;
	const chave = brcode.normalizarChave(r.CHAVE_PIX);
	// A baixa do PIX só aceita conta que "Movimenta Pix" (com o plano e o centro de custo do Pix)
	return { codigo: Number(r.CODIGO), nome: c.texto(r.NOME), chave: chave ? chave.chave : '', chave_invalida: !!c.texto(r.CHAVE_PIX) && !chave, movimenta: c.texto(r.PIX).toUpperCase() === 'S' };
}

/** Tipo de recebimento com a integração: provedor, conta e de onde vêm as credenciais (sem abrir segredos). */
async function integracao(tipo, t = null) {
	if (!tipo) return null;
	const linha = await c.primeira(`SELECT * FROM ${FIN()}.tip_rece WHERE CODIGO = :tipo`, { tipo }, t);
	if (!linha) return { erro: `O tipo de recebimento ${tipo} do PIX do PDV não existe mais (Empresas > Parâmetros da empresa).` };
	const nome = c.texto(linha.NOME);
	if (c.texto(linha.PIX_SICREDI_CLIENT_ID) && c.texto(linha.PIX_SICREDI_CLIENT_SECRET)) {
		return { provedor: 'SICREDI', origem: 'tip_rece', tipo, nome, conta: Number(linha.CONTA) || 0, chave: c.texto(linha.PIX_SICREDI_CHAVE_PIX), ambiente: c.texto(linha.PIX_SICREDI_HOMOLOGACAO) === 'N' ? 'P' : 'T' };
	}
	const convenio = require('../../../financeiro/cobranca_bancaria/convenio');
	const conv = await convenio.ativoDoTipo(tipo, t);
	if (!conv) return { erro: `O tipo de recebimento "${nome}" não tem o PIX do Sicredi nem um convênio de cobrança ativo.` };
	const provedor = bancos.PROVEDOR_DO_BANCO[conv.banco];
	if (!provedor || provedor === 'SICREDI') return { erro: `O banco ${conv.banco} do convênio de "${nome}" não tem o PIX dinâmico no MaestriaTech PDV (Sicredi, Sicoob, Inter e Itaú).` };
	return {
		provedor, origem: 'convenio', tipo, nome, conta: conv.conta.codigo || 0, convenio: conv, ambiente: conv.ambiente,
		chave: conv.chave_pix || (provedor === 'ITAU' ? c.texto(linha.CHAVE_PIX_ITAU) : ''),
	};
}

/**
 * Como o PDV cobra o PIX na empresa: { modo: DINAMICO|ESTATICO|MANUAL, provedor, conta, aviso }. Leve (não abre as
 * credenciais): usada no contexto da estação e ao gerar o QR.
 */
async function configuracao(filial, contaPadrao, t = null) {
	const cfg = await configuracaoBase(filial, contaPadrao, t);
	if (cfg.modo !== 'MANUAL' && cfg.conta && !cfg.conta.movimenta) {
		cfg.aviso = `A conta ${cfg.conta.nome} não movimenta Pix: marque "Movimenta Pix" em Financeiro > Contas movimento para receber PIX com QR Code.`;
		cfg.bloqueado = true;
	}
	return cfg;
}

async function configuracaoBase(filial, contaPadrao, t = null) {
	const padrao = await conta(contaPadrao, t);
	const tipo = await parametroTipo(filial, t);
	let aviso = '';
	if (tipo) {
		const integ = await integracao(tipo, t);
		if (integ && !integ.erro) {
			const contaInteg = (integ.conta && integ.conta !== (padrao && padrao.codigo) ? await conta(integ.conta, t) : null) || padrao;
			const chave = brcode.normalizarChave(integ.chave) || (contaInteg && contaInteg.chave ? { chave: contaInteg.chave } : null);
			if (chave) {
				return { modo: 'DINAMICO', provedor: integ.provedor, banco: bancos.BANCOS[integ.provedor].nome, integracao: integ, chave: chave.chave, conta: contaInteg, padrao, aviso: '' };
			}
			aviso = `Falta a chave PIX da integração "${integ.nome}" (ou da conta ${contaInteg ? contaInteg.nome : ''}).`;
		} else if (integ) aviso = integ.erro;
	}
	if (padrao && padrao.chave) return { modo: 'ESTATICO', provedor: null, chave: padrao.chave, conta: padrao, padrao, aviso };
	if (padrao && padrao.chave_invalida) aviso = `A chave PIX da conta ${padrao.nome} não é válida (Financeiro > Contas movimento).`;
	return { modo: 'MANUAL', provedor: null, chave: '', conta: padrao, padrao, aviso: aviso || (padrao ? `Sem QR Code: informe a chave PIX da conta ${padrao.nome} em Financeiro > Contas movimento.` : '') };
}

/** Resumo para o contexto da estação. */
async function resumo(filial, contaPadrao) {
	try {
		const cfg = await configuracao(filial, contaPadrao);
		return { modo: cfg.bloqueado ? 'MANUAL' : cfg.modo, banco: cfg.banco || null, aviso: cfg.aviso || null };
	} catch (e) {
		return { modo: 'MANUAL', banco: null, aviso: `Não foi possível ler a configuração do PIX: ${e.message}` };
	}
}

async function empresaDoQr(filial, t = null) {
	const r = await c.primeira(`SELECT TRIM(NOME_FANTASIA) FANTASIA, TRIM(RAZAO_SOCIAL) RAZAO, TRIM(CIDADE) CIDADE FROM ${c.PRI()}.empresas WHERE FILIAL = :filial`, { filial }, t);
	return { nome: (r && (r.RAZAO || r.FANTASIA)) || 'RECEBEDOR', cidade: (r && r.CIDADE) || 'BRASIL' };
}

/** Cliente da API Pix do banco, com as credenciais abertas. */
async function clienteDoBanco(integ) {
	if (integ.origem === 'tip_rece') {
		const pixSicredi = require('../../../financeiro/link_pagamento/pix_sicredi');
		const conf = await pixSicredi.configuracao(integ.tipo);
		if (!conf.ok) throw new bancos.ErroPix(422, conf.motivo);
		return bancos.criarCliente({
			provedor: 'SICREDI', ambiente: conf.homologacao ? 'T' : 'P', clientId: conf.clientId, clientSecret: conf.clientSecret,
			certPem: conf.cert, chavePem: conf.key, ca: conf.ca, senha: conf.senha, chaveCache: `${c.P()}:tipo${integ.tipo}`,
		});
	}
	const convenio = require('../../../financeiro/cobranca_bancaria/convenio');
	const cred = await convenio.credenciaisAbertas(integ.convenio);
	return bancos.criarCliente({
		provedor: integ.provedor, ambiente: integ.ambiente, clientId: cred.clientId, clientSecret: cred.clientSecret,
		certPem: cred.certPem, chavePem: cred.chavePem, contaCorrente: integ.convenio.conta_corrente, chaveCache: `${c.P()}:conv${integ.convenio.id}`,
	});
}

const dataSql = (d) => (d ? c.agoraSql(d) : null);
const soma = (s, segundos) => new Date(s.getTime() + segundos * 1000);

function paraTela(l) {
	if (!l) return null;
	return {
		id: Number(l.ID), modo: l.MODO, provedor: l.PROVEDOR || null, txid: c.texto(l.TXID), valor: regras.r2(l.VALOR), copia_cola: c.texto(l.COPIA_COLA),
		situacao: l.SITUACAO, paga: SITUACOES_PAGAS.includes(l.SITUACAO), e2eid: c.texto(l.E2EID) || null, valor_pago: l.VALOR_PAGO === null ? null : regras.r2(l.VALOR_PAGO),
		criada_em: l.CRIADA_TXT || null, expira_em: l.EXPIRA_TXT || null, paga_em: l.PAGA_TXT || null,
		mensagem: c.texto(l.MENSAGEM) || null, usada: !!Number(l.FATURAMENTO_ID),
		segundos_restantes: l.EXPIRA_TXT && l.SITUACAO === 'ATIVA' ? Math.max(0, Number(l.RESTANTES) || 0) : null,
	};
}

// Datas em texto e as contas de tempo no próprio SQL, com a hora da API (evita o fuso do driver)
const CAMPOS = (agora) => `P.*, DATE_FORMAT(P.CRIADA_EM, '%Y-%m-%d %H:%i:%s') CRIADA_TXT, DATE_FORMAT(P.EXPIRA_EM, '%Y-%m-%d %H:%i:%s') EXPIRA_TXT,
	DATE_FORMAT(P.PAGA_EM, '%Y-%m-%d %H:%i:%s') PAGA_TXT, TIMESTAMPDIFF(SECOND, '${agora}', P.EXPIRA_EM) RESTANTES,
	TIMESTAMPDIFF(SECOND, P.ULTIMA_CONSULTA, '${agora}') DESDE_CONSULTA`;

async function ler(id, t = null, travar = false) {
	return c.primeira(`SELECT ${CAMPOS(c.agoraSql())} FROM ${c.PRI()}.pdv_pix P WHERE P.ID = :id ${travar ? 'FOR UPDATE' : ''}`, { id: c.inteiro(id) }, t);
}

/** Base comum: empresa liberada, estação com caixa e a cobrança desta estação. */
async function daEstacao(req, empresa, id) {
	const caixa = require('../caixa');
	const { filial, est } = await caixa.base(req, empresa);
	const l = await ler(id);
	if (!l || Number(l.ESTACAO_ID) !== est.id) throw new regras.ErroPdv(404, 'pix_nao_encontrado', 'Cobrança PIX não encontrada nesta estação.');
	return { filial, est, l };
}

/**
 * Gera o QR. Corpo: { empresa, valor, chave_venda }. Com o banco fora do ar e chave na conta, cai para o QR estático
 * (com o aviso). Exige o caixa aberto da estação.
 */
async function gerar(req, corpo = {}) {
	const caixa = require('../caixa');
	const ctx = require('../contexto');
	const { filial, est } = await caixa.base(req, corpo.empresa);
	const sessao = await caixa.sessaoDaEstacao(req, est);
	const valor = regras.r2(corpo.valor);
	if (!(valor > 0)) throw new regras.ErroPdv(422, 'campos_invalidos', 'Informe o valor do PIX.');
	if (valor > 999999.99) throw new regras.ErroPdv(422, 'campos_invalidos', 'Valor do PIX acima do limite.');
	const chaveVenda = c.cortar(corpo.chave_venda, 36);
	const emp = await ctx.empresa(filial);
	const cfg = await configuracao(filial, emp.conta_pix);
	if (cfg.modo === 'MANUAL') throw new regras.ErroPdv(422, 'pix_sem_qr', cfg.aviso || 'O PIX desta empresa não tem QR Code configurado.');
	if (cfg.bloqueado) throw new regras.ErroPdv(422, 'pix_conta_sem_pix', cfg.aviso);
	const dono = await empresaDoQr(filial);
	const agora = new Date();
	let registro = null;
	let aviso = cfg.aviso || null;
	if (cfg.modo === 'DINAMICO') {
		const txid = brcode.novoTxid(32);
		try {
			const api = await clienteDoBanco(cfg.integracao);
			const cob = await api.criar(txid, { valor, expiracao: EXPIRACAO_DINAMICO, chave: cfg.chave, solicitacao: `Compra em ${dono.nome}` });
			const copiaCola = cob.copiaCola || (cob.location ? brcode.dinamico({ location: cob.location, nome: dono.nome, cidade: dono.cidade }) : '');
			if (!copiaCola) throw new bancos.ErroPix(502, `${api.nome}: a cobrança foi criada sem o código do QR.`);
			registro = {
				MODO: 'DINAMICO', PROVEDOR: cfg.provedor, TIPO_RECEBIMENTO_ID: cfg.integracao.tipo, CONTA_ID: cfg.conta ? cfg.conta.codigo : null,
				TXID: cob.txid || txid, COPIA_COLA: copiaCola, LOCATION: c.cortar(cob.location, 255) || null, EXPIRA_EM: soma(agora, EXPIRACAO_DINAMICO),
			};
		} catch (e) {
			const motivo = e instanceof bancos.ErroPix || e.status ? e.message : `Falha ao criar a cobrança: ${e.message}`;
			const padrao = cfg.padrao;
			if (!padrao || !padrao.chave || !padrao.movimenta) throw new regras.ErroPdv(e.status && e.status < 500 ? 422 : 502, 'pix_banco_recusou', motivo);
			aviso = `${motivo} Foi gerado o QR estático da conta ${padrao.nome}: confira o recebimento no aplicativo do banco antes de confirmar.`;
			cfg.conta = padrao;
			cfg.chave = padrao.chave;
		}
	}
	if (!registro) {
		const txid = brcode.novoTxid(25);
		registro = {
			MODO: 'ESTATICO', PROVEDOR: null, TIPO_RECEBIMENTO_ID: null, CONTA_ID: cfg.conta ? cfg.conta.codigo : null, TXID: txid,
			COPIA_COLA: brcode.estatico({ chave: cfg.chave, valor, txid, nome: dono.nome, cidade: dono.cidade }), LOCATION: null, EXPIRA_EM: null,
		};
	}
	const id = await c.inserir(`INSERT INTO ${c.PRI()}.pdv_pix (CHAVE_VENDA, ESTACAO_ID, CAIXA_SESSAO_ID, FILIAL, USUARIO_ID, MODO, PROVEDOR, TIPO_RECEBIMENTO_ID,
			CONTA_ID, TXID, VALOR, COPIA_COLA, LOCATION, SITUACAO, CRIADA_EM, EXPIRA_EM)
		VALUES (:chave, :estacao, :sessao, :filial, :usuario, :modo, :provedor, :tipo, :conta, :txid, :valor, :copia, :location, 'ATIVA', :criada, :expira)`, {
		chave: chaveVenda, estacao: est.id, sessao: Number(sessao.id) || null, filial, usuario: Number(req.userId) || 0, modo: registro.MODO,
		provedor: registro.PROVEDOR, tipo: registro.TIPO_RECEBIMENTO_ID, conta: registro.CONTA_ID, txid: registro.TXID, valor, copia: registro.COPIA_COLA,
		location: registro.LOCATION, criada: dataSql(agora), expira: dataSql(registro.EXPIRA_EM),
	});
	return { ...paraTela(await ler(id)), conta: cfg.conta ? cfg.conta.nome : null, banco: registro.PROVEDOR ? bancos.BANCOS[registro.PROVEDOR].nome : null, aviso };
}

async function atualizar(id, campos, t = null) {
	const sets = Object.keys(campos).map((k) => `${k} = :${k}`).join(', ');
	await c.executar(`UPDATE ${c.PRI()}.pdv_pix SET ${sets} WHERE ID = :id`, { ...campos, id }, t);
}

/** Atualiza pelo banco a cobrança dinâmica ainda ativa (no máximo uma consulta a cada 2 s). */
async function sincronizar(l, { forcar = false } = {}) {
	if (l.MODO !== 'DINAMICO' || l.SITUACAO !== 'ATIVA') return l;
	if (!forcar && l.ULTIMA_CONSULTA && Number(l.DESDE_CONSULTA) * 1000 < INTERVALO_CONSULTA_MS) return l;
	const id = Number(l.ID);
	try {
		const integ = await integracao(Number(l.TIPO_RECEBIMENTO_ID));
		if (!integ || integ.erro) throw new bancos.ErroPix(422, (integ && integ.erro) || 'A integração do PIX não está mais configurada.');
		const api = await clienteDoBanco(integ);
		const r = await api.consultar(c.texto(l.TXID));
		const campos = { ULTIMA_CONSULTA: c.agoraSql(), MENSAGEM: null };
		if (r.pago) Object.assign(campos, { SITUACAO: 'CONCLUIDA', E2EID: c.cortar(r.e2eid, 35) || null, VALOR_PAGO: r.valorPago || regras.r2(l.VALOR), PAGA_EM: dataSql(r.pagoEm || new Date()) });
		else if (['REMOVIDA_PELO_USUARIO_RECEBEDOR', 'REMOVIDA_PELO_PSP'].includes(r.status)) campos.SITUACAO = 'CANCELADA';
		else if (l.EXPIRA_TXT && Number(l.RESTANTES) < -30) campos.SITUACAO = 'EXPIRADA';
		await atualizar(id, campos);
	} catch (e) {
		await atualizar(id, { ULTIMA_CONSULTA: c.agoraSql(), MENSAGEM: c.cortar(e.message, 500) });
	}
	return ler(id);
}

async function consultar(req, id, query = {}) {
	const { l } = await daEstacao(req, query.empresa, id);
	return paraTela(await sincronizar(l));
}

/** "Recebi o PIX" do QR estático: o operador confirma; fica no log com o valor e o txid. */
async function confirmar(req, id, corpo = {}) {
	const { est, l } = await daEstacao(req, corpo.empresa, id);
	if (l.MODO !== 'ESTATICO') throw new regras.ErroPdv(422, 'pix_dinamico', 'O PIX pela cobrança do banco é confirmado pelo próprio banco.');
	if (SITUACOES_PAGAS.includes(l.SITUACAO)) return paraTela(l);
	if (l.SITUACAO !== 'ATIVA') throw new regras.ErroPdv(409, 'pix_inativo', 'Este QR foi cancelado. Gere outro.');
	const t = await c.transacao();
	try {
		const atual = await ler(l.ID, t, true);
		if (atual.SITUACAO === 'ATIVA') {
			await atualizar(Number(l.ID), { SITUACAO: 'CONFIRMADA_PELO_OPERADOR', CONFIRMADA_POR: Number(req.userId) || 0, PAGA_EM: c.agoraSql(), VALOR_PAGO: regras.r2(l.VALOR) }, t);
			const operador = await c.apelidoDe(req.userId, t);
			await c.logDesktop(t, req, operador, '5', `MaestriaTech PDV: PIX (QR ESTATICO) DE R$ ${c.decimalBr(l.VALOR)} CONFIRMADO PELO OPERADOR ${operador} NA ESTACAO ${est.descricao || est.nome} - TXID ${c.texto(l.TXID)}`);
		}
		await t.commit();
	} catch (e) {
		await t.rollback();
		throw e;
	}
	return paraTela(await ler(l.ID));
}

/** Cancela o QR (troca da forma de pagamento). Cobrança já paga: 409 pix_ja_pago. */
async function cancelar(req, id, corpo = {}) {
	const { l: inicial } = await daEstacao(req, corpo.empresa, id);
	let l = inicial;
	if (Number(l.FATURAMENTO_ID)) throw new regras.ErroPdv(409, 'pix_usado', 'Este PIX já está numa venda gravada.');
	if (l.MODO === 'DINAMICO' && l.SITUACAO === 'ATIVA') {
		l = await sincronizar(l, { forcar: true });
		if (l.SITUACAO === 'ATIVA') {
			let mensagem = null;
			try {
				const api = await clienteDoBanco(await integracao(Number(l.TIPO_RECEBIMENTO_ID)));
				const r = await api.cancelar(c.texto(l.TXID));
				if (r.pago) {
					await atualizar(Number(l.ID), { SITUACAO: 'CONCLUIDA', E2EID: c.cortar(r.e2eid, 35) || null, VALOR_PAGO: r.valorPago || regras.r2(l.VALOR), PAGA_EM: dataSql(r.pagoEm || new Date()) });
					l = await ler(l.ID);
				}
			} catch (e) {
				mensagem = c.cortar(`Não foi possível cancelar no banco: ${e.message}`, 500);
			}
			if (l.SITUACAO === 'ATIVA') await atualizar(Number(l.ID), { SITUACAO: 'CANCELADA', MENSAGEM: mensagem });
		}
	} else if (l.SITUACAO === 'ATIVA') {
		await atualizar(Number(l.ID), { SITUACAO: 'CANCELADA' });
	}
	l = await ler(l.ID);
	if (SITUACOES_PAGAS.includes(l.SITUACAO)) {
		throw new regras.ErroPdv(409, 'pix_ja_pago', `O cliente já pagou este PIX (R$ ${c.decimalBr(l.VALOR_PAGO || l.VALOR)}). Conclua a venda com ele ou devolva o valor pelo aplicativo do banco.`, { pix: paraTela(l) });
	}
	return paraTela(l);
}

/**
 * Para a venda (dentro da transação dela): confere as cobranças informadas e devolve { conta, ids }. Lança 422 quando
 * alguma não é desta estação, não foi paga, já foi usada ou a soma não bate com o PIX da venda.
 */
async function conferirParaVenda(t, { ids, estacao, valor }) {
	const lista = [...new Set((Array.isArray(ids) ? ids : []).map(c.inteiro).filter((x) => x > 0))];
	if (!lista.length) return null;
	const linhas = await c.consultar(`SELECT * FROM ${c.PRI()}.pdv_pix WHERE ID IN (:ids) FOR UPDATE`, { ids: lista }, t);
	const problemas = [];
	for (const id of lista) {
		const l = linhas.find((x) => Number(x.ID) === id);
		if (!l || Number(l.ESTACAO_ID) !== estacao) problemas.push(`PIX ${id} não encontrado nesta estação`);
		else if (!SITUACOES_PAGAS.includes(l.SITUACAO)) problemas.push(`PIX ${id} ainda não foi pago (${l.SITUACAO.toLowerCase()})`);
		else if (Number(l.FATURAMENTO_ID)) problemas.push(`PIX ${id} já foi usado em outra venda`);
	}
	if (problemas.length) throw new regras.ErroPdv(422, 'pix_invalido', `PIX da venda: ${problemas.join('; ')}.`, { problemas });
	const total = regras.r2(linhas.reduce((s, l) => s + regras.r2(l.VALOR), 0));
	if (Math.abs(total - regras.r2(valor)) > 0.004) {
		throw new regras.ErroPdv(422, 'pix_valor_diferente', `O PIX recebido (R$ ${c.decimalBr(total)}) é diferente do PIX da venda (R$ ${c.decimalBr(valor)}).`);
	}
	const contas = [...new Set(linhas.map((l) => Number(l.CONTA_ID) || 0))];
	return { ids: lista, conta: contas.length === 1 ? contas[0] : 0 };
}

/** Liga as cobranças à venda gravada. */
async function ligarVenda(t, ids, { chave, nota, titulo }) {
	if (!ids || !ids.length) return;
	await c.executar(`UPDATE ${c.PRI()}.pdv_pix SET CHAVE_VENDA = :chave, FATURAMENTO_ID = :nota, TITULO_ID = :titulo WHERE ID IN (:ids)`,
		{ chave, nota, titulo: titulo || null, ids }, t);
}

module.exports = { configuracao, resumo, gerar, consultar, confirmar, cancelar, conferirParaVenda, ligarVenda, paraTela, SITUACOES_PAGAS, EXPIRACAO_DINAMICO };
