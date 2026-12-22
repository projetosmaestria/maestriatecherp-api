const b = require('../dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const notificacao = require('../../../utils/notificacao');
const configuracao = require('../credito_ibscbs/configuracao');
const cliente = require('../credito_ibscbs/cliente');
const licenca = require('../credito_ibscbs/licenca');
const espera = require('../credito_ibscbs/espera');
const { PRI, PUB, exigir, existe, temModo, ErroCredencial, SEM_SCRIPT_MODO } = require('./estrutura');
const regras = require('./regras');
const teste = require('./teste');

/*
 * Validar integração (decisão 5): roteiro contra a Receita, só na produção restrita e só para supervisor ou acesso
 * restrito, com a credencial gravada. Uma validação por vez por raiz de CNPJ.
 *
 *   1. token: o mesmo "Testar credencial" (grava o resultado e passa pela recusa do painel);
 *   2. creditos, debitos, pagamentos e recolhimentos: pelas rotinas normais de cada tela (solicitar → situação → download
 *      → leitura e gravação), cada uma na sua cota do dia;
 *   3. darf_pcont (DARF do saldo do período anterior) e darf_rad (uma nota "Aguardando o fornecedor"; sem nota, PULADO):
 *      pela rotina do DARF da CBS, depois das quatro buscas (o saldo e as notas vêm delas). Na produção restrita o DARF é
 *      de teste e não cria título.
 *
 * Modo PRODUCAO_LEITURA (decisão 14 da segunda entrega): na Produção, só o token e as quatro buscas, sem os passos de
 * DARF (nem como PULADO); só pelo Acesso restrito e depois de uma validação CONCLUIDA na produção restrita da mesma raiz.
 * DARF só é pedido com o modo, a validação e a configuração na produção restrita (regras.darfPermitido).
 *
 * O andamento segue num laço deste processo (a cada 15 s) e, se o processo parar, pela conferência de 5 em 5 minutos
 * das rotinas da CBS (debito_cbs/cron.js) ou ao abrir a validação na tela. A situação de um pedido só é consultada depois
 * de max(tEASegundos, 30) s (credito_ibscbs/espera.js, decisão 11). Passo que a Receita não conclui em 6 horas
 * falha por tempo. O JSON bruto de cada download fica no passo (cliente.baixar → aoBaixar), sem token, sem segredo e
 * sem URL assinada; o segredo nunca sai do servidor.
 */

const BUSCAS = ['creditos', 'debitos', 'pagamentos', 'recolhimentos'];
const DARFS = regras.PASSOS_DARF;
const INTERVALO_MS = 15000;
// Passo em andamento sem busca/DARF criado há mais que isso: o processo parou no meio
const MINUTOS_INTERROMPIDO = 10;
const MOTIVO_SUBSTITUICAO = 'Validação da integração da CBS (produção restrita).';
const FMT = "'%Y-%m-%d %H:%i:%s'";

// Validações conduzidas por este processo (empresa|id)
const conduzindo = new Set();
const chaveConducao = (id) => `${bancoEmpresa.chave()}|${id}`;
const dormir = (ms) => new Promise((ok) => { setTimeout(ok, ms); });

const lerValidacao = (id) => b.consultar(`SELECT V.*, DATE_FORMAT(V.INICIADA_EM, ${FMT}) INICIADA, DATE_FORMAT(V.CONCLUIDA_EM, ${FMT}) CONCLUIDA, TRIM(U.NOME) POR
	FROM ${PRI}.cbs_validacao V LEFT JOIN ${PUB}.cad_vend U ON U.CODIGO = V.INICIADA_POR WHERE V.ID = :id`, { id }).then((l) => l[0] || null);

const lerPassos = (id, { resposta = false } = {}) => b.consultar(`SELECT ID, PASSO, SITUACAO, DATE_FORMAT(INICIO, ${FMT}) INICIO, DATE_FORMAT(FIM, ${FMT}) FIM, SEGUNDOS, ESTIMADO_SEGUNDOS,
		REGISTRO_ID, TIQUETE, HTTP, MENSAGEM, IFNULL(LENGTH(RESPOSTA), 0) TAMANHO, TIMESTAMPDIFF(MINUTE, INICIO, NOW()) MINUTOS, TIMESTAMPDIFF(SECOND, INICIO, NOW()) DECORRIDOS${resposta ? ', RESPOSTA' : ''}
	FROM ${PRI}.cbs_validacao_passo WHERE VALIDACAO_ID = :id`, { id }).then((l) => {
	const ordem = regras.PASSOS.map((p) => p.passo);
	return l.sort((a, x) => ordem.indexOf(a.PASSO) - ordem.indexOf(x.PASSO));
});

/** Marca o passo como em andamento. Só quem marca segue (duas conduções ao mesmo tempo não pedem duas vezes). */
const tomar = async (validacao, passo) => !!await b.executar(`UPDATE ${PRI}.cbs_validacao_passo SET SITUACAO = 'EM_ANDAMENTO', INICIO = NOW()
	WHERE VALIDACAO_ID = :validacao AND PASSO = :passo AND SITUACAO = 'PENDENTE'`, { validacao, passo });

/** Fecha o passo (OK, FALHOU ou PULADO) com o tempo desde o início. */
const fechar = (validacao, passo, situacao, { mensagem = null, http = null } = {}) => b.executar(`UPDATE ${PRI}.cbs_validacao_passo
	SET SITUACAO = :situacao, FIM = NOW(), SEGUNDOS = TIMESTAMPDIFF(SECOND, INICIO, NOW()), HTTP = IFNULL(:http, HTTP), MENSAGEM = :mensagem
	WHERE VALIDACAO_ID = :validacao AND PASSO = :passo AND SITUACAO IN ('PENDENTE', 'EM_ANDAMENTO')`, { validacao, passo, situacao, mensagem: regras.corte(mensagem) || null, http });

/** Busca ou DARF criado: guarda o registro, o tíquete e o tempo estimado pela Receita. */
async function registrarPedido(validacao, passo, tabela, registro, estimado) {
	const [l] = await b.consultar(`SELECT TIQUETE FROM ${PRI}.${tabela} WHERE ID = :registro`, { registro });
	const est = Number(estimado) > 0 ? Number(estimado) : null;
	await b.executar(`UPDATE ${PRI}.cbs_validacao_passo SET REGISTRO_ID = :registro, TIQUETE = :tiquete, ESTIMADO_SEGUNDOS = :est, HTTP = 201, MENSAGEM = :m
		WHERE VALIDACAO_ID = :validacao AND PASSO = :passo`, {
		validacao, passo, registro, tiquete: (l && l.TIQUETE) || null, est, m: est ? `Pedido aceito. Tempo estimado pela Receita: ${est} s.` : 'Pedido aceito (a Receita não informou o tempo estimado).',
	});
}

/** Erro ao pedir: FALHOU com a mensagem (o que não é da Receita nem um 4xx vai para o console). */
async function falharPedido(validacao, passo, e) {
	if (!(e instanceof cliente.ErroReceita) && !(e && e.status >= 400 && e.status < 500)) console.error(`[validação CBS] ${passo}:`, e);
	await fechar(validacao, passo, 'FALHOU', { mensagem: e && e.message ? e.message : 'Erro inesperado.', http: (e && e.http) || null });
}

/** Mini requisição com o supervisor que iniciou (as rotinas do DARF leem as empresas liberadas pelo req). */
const reqDe = (v) => ({ userId: Number(v.INICIADA_POR) || 0, supervisor: 'S', restrito: false, body: {}, params: {}, query: {} });

// ---------- buscas (créditos, débitos, pagamentos e recolhimentos) ----------

const BUSCA = {
	creditos: {
		tabela: 'credito_ibscbs_consulta', existe: async () => !!(await require('../credito_ibscbs/estrutura').estrutura()).tabelas,
		pedir: (base, opcoes) => require('../credito_ibscbs/receita').solicitar(base, { origem: 'USUARIO', opcoes }), verificar: (id, opcoes) => require('../credito_ibscbs/receita').verificar(id, { opcoes }),
	},
	debitos: {
		tabela: 'debito_cbs_consulta', existe: async () => !!(await require('../debito_cbs/estrutura').estrutura()).tabelas,
		pedir: (base, opcoes) => require('../debito_cbs/receita').solicitar(base, { origem: 'USUARIO', opcoes }), verificar: (id, opcoes) => require('../debito_cbs/receita').verificar(id, { opcoes }),
	},
	pagamentos: {
		tabela: 'cbs_pagamento_consulta', existe: () => require('../pagamento_cbs/estrutura').existe(),
		pedir: (base, opcoes) => require('../pagamento_cbs/receita').solicitarApi(base, 'PAGAMENTOS', { origem: 'USUARIO', opcoes }), verificar: (id, opcoes) => require('../pagamento_cbs/receita').verificar(id, { opcoes }),
	},
	recolhimentos: {
		tabela: 'cbs_pagamento_consulta', existe: () => require('../pagamento_cbs/estrutura').existe(),
		pedir: (base, opcoes) => require('../pagamento_cbs/receita').solicitarApi(base, 'RECOLHIMENTOS', { origem: 'USUARIO', opcoes }), verificar: (id, opcoes) => require('../pagamento_cbs/receita').verificar(id, { opcoes }),
	},
};
const DARF = { tabela: 'cbs_darf', existe: async () => !!(await require('../darf_cbs/estrutura').estrutura()).tabelas, verificar: (id, opcoes) => require('../darf_cbs/receita').verificar(id, { opcoes }) };
const definicao = (passo) => BUSCA[passo] || (DARFS.includes(passo) ? DARF : null);
const SEM_TELA = 'O banco desta empresa ainda não tem a tela desta busca (script dela não aplicado).';

async function iniciarBusca(v, passo, opcoes) {
	if (!await tomar(v.ID, passo)) return;
	const d = BUSCA[passo];
	try {
		if (!await d.existe()) { await fechar(v.ID, passo, 'PULADO', { mensagem: SEM_TELA }); return; }
		const r = await d.pedir(v.CNPJ_BASE, opcoes);
		await registrarPedido(v.ID, passo, d.tabela, r.id, r.segundos);
	} catch (e) { await falharPedido(v.ID, passo, e); }
}

// ---------- DARF ----------

const hojeLocal = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

/** Pede o DARF e, se já houver um valendo para o mesmo período ou nota, substitui (só na produção restrita: DARF de teste). */
async function pedirDarf(req, corpo, opcoes) {
	const darf = require('../darf_cbs/receita');
	try { return await darf.pedir(req, corpo, opcoes); } catch (e) {
		const abertos = (e && e.abertos) || [];
		if (e.status !== 409 || abertos.length !== 1) throw e;
		return darf.pedir(req, { ...corpo, substituir_id: abertos[0], motivo: MOTIVO_SUBSTITUICAO }, opcoes);
	}
}

/** Uma nota "Aguardando o fornecedor" da raiz com valor para o DARF (a mais recente), ou null. */
async function notaAguardando(base) {
	const cat = require('../credito_ibscbs/catalogo');
	const e = await require('../credito_ibscbs/estrutura').estrutura();
	const x = cat.expressoes('CBS', e);
	const [l] = await b.consultar(`SELECT T.id FROM (SELECT D.ID id, D.EMISSAO emissao, ${x.situacao} situacao, ${x.aApropriar} valor ${cat.origem('CBS', e)}
			WHERE D.CNPJ_BASE = :base AND D.TIPO = 'AQUISICAO' AND D.CANCELADO <> 'S' AND D.CHAVE IS NOT NULL) T
		WHERE T.situacao = 'AGUARDANDO_FORNECEDOR' AND T.valor >= :minimo ORDER BY T.emissao DESC, T.id DESC LIMIT 1`, { base, minimo: require('../darf_cbs/regras').MINIMO_ADQUIRENTE });
	return l ? Number(l.id) : null;
}

const modoDe = (v) => v.MODO || 'PRODUCAO_RESTRITA';

async function iniciarDarf(v, passo, opcoes) {
	// Nunca DARF fora da produção restrita (o modo somente leitura nem cria os passos de DARF)
	if (!regras.MODOS[modoDe(v)].darf || v.AMBIENTE !== 'PRODUCAO_RESTRITA') return;
	if (!await tomar(v.ID, passo)) return;
	const base = v.CNPJ_BASE;
	try {
		const atual = configuracao.paraTela(await configuracao.ler(null, base)).ambiente;
		if (!regras.darfPermitido({ modo: modoDe(v), ambienteValidacao: v.AMBIENTE, ambienteAtual: atual })) {
			await fechar(v.ID, passo, 'FALHOU', { mensagem: 'O ambiente da credencial mudou para a Produção durante a validação: o DARF não foi pedido (seria um DARF de verdade).' });
			return;
		}
		if (!await DARF.existe()) { await fechar(v.ID, passo, 'PULADO', { mensagem: 'O banco desta empresa ainda não tem o DARF da CBS (script_darf_cbs).' }); return; }
		let corpo;
		if (passo === 'darf_pcont') {
			const p = require('../darf_cbs/regras').periodo(require('../painel_cbs/regras').periodoAnterior(hojeLocal()));
			const saldo = await require('../darf_cbs/consulta').saldoPeriodo(base, p.iso);
			if (!(saldo.saldo > 0)) { await fechar(v.ID, passo, 'PULADO', { mensagem: `O período ${p.receita} não tem saldo devedor segundo os débitos da Receita: não há DARF do período para pedir.` }); return; }
			corpo = { tipo: 'CONTRIBUINTE', base, periodo: p.receita, opcao: 'PAGAMENTO_TOTAL', conferido: true, criar_titulo: false };
		} else {
			const nota = await notaAguardando(base);
			if (!nota) { await fechar(v.ID, passo, 'PULADO', { mensagem: 'Nenhuma nota de compra em "Aguardando o fornecedor" com valor para o DARF (mínimo R$ 10,00) nos créditos da Receita.' }); return; }
			corpo = { tipo: 'ADQUIRENTE', ids: [nota], opcao: 'PAGAMENTO_TOTAL', abater: false, criar_titulo: false };
		}
		const r = await pedirDarf(reqDe(v), corpo, opcoes);
		await registrarPedido(v.ID, passo, DARF.tabela, r.id, r.segundos);
	} catch (e) { await falharPedido(v.ID, passo, e); }
}

// ---------- andamento ----------

/** Situação do registro criado pelo passo: 'OK', 'FALHOU' (com a mensagem) ou null (ainda na Receita). */
async function situacaoRegistro(passo, registro) {
	const ehDarf = DARFS.includes(passo);
	const [l] = await b.consultar(`SELECT ID, SITUACAO, MENSAGEM FROM ${PRI}.${definicao(passo).tabela} WHERE ID = :registro`, { registro });
	if (!l) return { situacao: 'FALHOU', mensagem: 'O registro da busca não existe mais.' };
	if (ehDarf) {
		if (l.SITUACAO === 'SOLICITADO') return null;
		if (l.SITUACAO === 'ERRO') return { situacao: 'FALHOU', mensagem: l.MENSAGEM || 'A Receita não gerou o DARF.' };
		if (l.SITUACAO === 'SUBSTITUIDO') return { situacao: 'FALHOU', mensagem: 'O DARF foi substituído antes de a validação terminar.' };
		return { situacao: 'OK', extra: `DARF nº ${l.ID} gerado${l.MENSAGEM ? `: ${l.MENSAGEM}` : '.'}` };
	}
	if (l.SITUACAO === 'CONCLUIDA') return { situacao: 'OK', extra: 'Arquivo baixado, lido e gravado.' };
	if (['ERRO', 'EXPIRADA'].includes(l.SITUACAO)) return { situacao: 'FALHOU', mensagem: l.MENSAGEM || 'A Receita não conseguiu preparar o arquivo.' };
	return null;
}

/** Confere um passo em andamento: pede a situação à Receita pela rotina da tela e fecha quando terminar. */
async function conferir(v, p, opcoes) {
	if (!p.REGISTRO_ID) {
		if (Number(p.MINUTOS) >= MINUTOS_INTERROMPIDO) await fechar(v.ID, p.PASSO, 'FALHOU', { mensagem: 'O passo foi interrompido (o servidor parou no meio). Rode a validação de novo.' });
		return;
	}
	if (Number(p.MINUTOS) >= regras.LIMITE_HORAS * 60) {
		await fechar(v.ID, p.PASSO, 'FALHOU', { mensagem: `A Receita não concluiu em ${regras.LIMITE_HORAS} horas.` });
		return;
	}
	// Decisão 11: nada de perguntar a situação antes de max(tEASegundos, 30) s (a tela também confere PROXIMA_VERIFICACAO)
	if (!espera.podeConsultar(p.DECORRIDOS, p.ESTIMADO_SEGUNDOS)) return;
	try { await definicao(p.PASSO).verificar(Number(p.REGISTRO_ID), opcoes); } catch (e) {
		// Receita instável: tenta de novo na próxima volta (até o limite de horas)
		if (!(e instanceof cliente.ErroReceita)) console.error(`[validação CBS] ${p.PASSO}:`, e.message);
		await b.executar(`UPDATE ${PRI}.cbs_validacao_passo SET MENSAGEM = :m, HTTP = IFNULL(:http, HTTP) WHERE ID = :id AND SITUACAO = 'EM_ANDAMENTO'`,
			{ id: p.ID, m: regras.corte(`Ainda tentando: ${e.message}`), http: e.http || null });
		return;
	}
	const s = await situacaoRegistro(p.PASSO, Number(p.REGISTRO_ID));
	if (!s) return;
	if (s.situacao === 'FALHOU') { await fechar(v.ID, p.PASSO, 'FALHOU', { mensagem: s.mensagem }); return; }
	const [x] = await b.consultar(`SELECT TIMESTAMPDIFF(SECOND, INICIO, NOW()) s, RESPOSTA IS NULL sem FROM ${PRI}.cbs_validacao_passo WHERE ID = :id`, { id: p.ID });
	const extra = `${s.extra}${x && Number(x.sem) === 1 ? ' (a resposta bruta não foi guardada)' : ''}`;
	await fechar(v.ID, p.PASSO, 'OK', { mensagem: regras.mensagemConcluido(x ? x.s : 0, p.ESTIMADO_SEGUNDOS, extra), http: 200 });
}

/** Uma volta da validação: confere os passos, começa os que podem começar e fecha a validação no fim. Devolve true quando acabou. */
async function avancar(id, opcoes = {}) {
	const v = await lerValidacao(id);
	if (!v || v.SITUACAO !== 'EM_ANDAMENTO') return true;
	let passos = await lerPassos(id);
	const de = (passo) => passos.find((p) => p.PASSO === passo) || {};
	const token = de('token');
	if (token.SITUACAO === 'EM_ANDAMENTO' && Number(token.MINUTOS) >= MINUTOS_INTERROMPIDO) {
		await fechar(id, 'token', 'FALHOU', { mensagem: 'O passo foi interrompido (o servidor parou no meio). Rode a validação de novo.' });
	}
	passos = await lerPassos(id);
	if (['FALHOU', 'PULADO'].includes(de('token').SITUACAO)) {
		for (const p of passos) if (p.SITUACAO === 'PENDENTE') await fechar(id, p.PASSO, 'PULADO', { mensagem: 'Não rodou: a Receita não entregou a chave de acesso (token).' });
	} else if (de('token').SITUACAO === 'OK') {
		for (const passo of BUSCAS) if (de(passo).SITUACAO === 'PENDENTE') await iniciarBusca(v, passo, opcoes);
		for (const p of await lerPassos(id)) if (p.SITUACAO === 'EM_ANDAMENTO' && p.PASSO !== 'token') await conferir(v, p, opcoes);
		passos = await lerPassos(id);
		if (!regras.MODOS[modoDe(v)].darf) {
			// O modo não tem DARF: passo de DARF que apareça no banco não roda (fecha para a validação terminar)
			for (const passo of DARFS) if (de(passo).SITUACAO === 'PENDENTE') await fechar(id, passo, 'FALHOU', { mensagem: 'A validação somente leitura não pede DARF.' });
		} else if (BUSCAS.every((passo) => !['PENDENTE', 'EM_ANDAMENTO'].includes(de(passo).SITUACAO))) {
			for (const passo of DARFS) if (de(passo).SITUACAO === 'PENDENTE') await iniciarDarf(v, passo, opcoes);
		}
	}
	return finalizar(id);
}

/** Fecha a validação quando nenhum passo está pendente ou em andamento e avisa quem iniciou. Devolve true quando acabou. */
async function finalizar(id) {
	const passos = await lerPassos(id);
	const situacao = regras.situacaoFinal(passos.map((p) => ({ situacao: p.SITUACAO })));
	if (!situacao) return false;
	const marcou = await b.executar(`UPDATE ${PRI}.cbs_validacao SET SITUACAO = :situacao, CONCLUIDA_EM = NOW() WHERE ID = :id AND SITUACAO = 'EM_ANDAMENTO'`, { id, situacao });
	if (!marcou) return true;
	const v = await lerValidacao(id);
	if (v && v.INICIADA_POR) {
		const certos = passos.filter((p) => p.SITUACAO === 'OK').length;
		const falhas = passos.filter((p) => p.SITUACAO === 'FALHOU').map((p) => regras.ROTULOS_PASSO[p.PASSO]);
		const ok = situacao === 'CONCLUIDA';
		const onde = modoDe(v) === 'PRODUCAO_LEITURA' ? 'na Produção da Receita (somente leitura)' : 'na produção restrita da Receita';
		await notificacao.criar(Number(v.INICIADA_POR), {
			tipo: 'AVISO', titulo: ok ? 'CBS: validação da integração concluída' : 'CBS: validação da integração com falhas', situacao: ok ? 'C' : 'E',
			link: require('../painel_cbs/regras').linkConfiguracao(v.CNPJ_BASE), registroTabela: 'cbs_validacao', registroId: Number(id),
			mensagem: ok ? `CNPJ ${v.CNPJ_BASE}: ${certos} passo(s) certos ${onde}. Baixe o relatório em Configurar.`
				: `CNPJ ${v.CNPJ_BASE}: falharam ${falhas.join(', ')}. Veja os passos e baixe o relatório em Configurar.`,
		}).catch(() => {});
	}
	return true;
}

/** Laço deste processo até a validação acabar. Nunca lança. */
async function conduzir(id, opcoes = {}) {
	const chave = chaveConducao(id);
	if (conduzindo.has(chave)) return;
	conduzindo.add(chave);
	const intervalo = opcoes.intervaloMs === undefined ? INTERVALO_MS : opcoes.intervaloMs;
	const limite = Date.now() + (regras.LIMITE_HORAS * 60 + 10) * 60000;
	try {
		while (Date.now() < limite) {
			if (await avancar(id, opcoes)) return;
			await dormir(intervalo);
		}
	} catch (e) { console.error(`[validação CBS] ${id}:`, e.message); } finally { conduzindo.delete(chave); }
}

/** Primeiro passo (token) e o laço. */
async function executar(id, opcoes = {}) {
	const v = await lerValidacao(id);
	if (!v) return;
	if (await tomar(id, 'token')) {
		try {
			const credencial = configuracao.credencial(await configuracao.ler(null, v.CNPJ_BASE));
			const r = await teste.testar(credencial, opcoes);
			await teste.registrar(v.CNPJ_BASE, r);
			await fechar(id, 'token', r.resultado === 'ACEITA' ? 'OK' : 'FALHOU', { mensagem: `${r.rotulo}. ${r.mensagem}`, http: r.http });
		} catch (e) { await falharPedido(id, 'token', e); }
	}
	await conduzir(id, opcoes);
}

// ---------- rotas ----------

/**
 * POST .../validacao: confere e cria a validação; o roteiro segue em segundo plano. opcoes.modo: PRODUCAO_RESTRITA
 * (padrão) ou PRODUCAO_LEITURA. Devolve { id, base, nome, ambiente, modo }.
 */
async function iniciar(req, base, opcoes = {}) {
	const modo = opcoes.modo === undefined || opcoes.modo === null || opcoes.modo === '' ? 'PRODUCAO_RESTRITA' : String(opcoes.modo);
	if (!regras.MODOS[modo]) throw new ErroCredencial(422, 'Modo da validação inválido: use PRODUCAO_RESTRITA ou PRODUCAO_LEITURA.');
	const leitura = modo === 'PRODUCAO_LEITURA';
	if (leitura && req.restrito !== true) {
		throw new ErroCredencial(403, 'A validação em Produção (somente leitura) é só para o Acesso restrito (equipe da MaestriaTech). Peça ao suporte da MaestriaTech para rodar.', { restrito: true });
	}
	await exigir();
	const comModo = await temModo();
	if (leitura && !comModo) throw new ErroCredencial(409, SEM_SCRIPT_MODO, { semScript: true });
	const c = await configuracao.ler(req, base);
	const t = configuracao.paraTela(c);
	if (leitura) {
		if (t.ambiente !== 'PRODUCAO') throw new ErroCredencial(422, 'A validação somente leitura roda só com o ambiente Produção. Na produção restrita, use a validação normal.');
	} else if (t.ambiente !== 'PRODUCAO_RESTRITA') {
		throw new ErroCredencial(422, 'A validação da integração roda só na produção restrita da Receita (dados fictícios). Troque o ambiente em Configurar para validar.');
	}
	if (!t.possui_credencial) throw new ErroCredencial(422, `Grave antes o ClientId e o ClientSecret da ${leitura ? 'Produção' : 'produção restrita'}, em Configurar.`);
	if (leitura) {
		const [restrita] = await b.consultar(`SELECT ID FROM ${PRI}.cbs_validacao WHERE CNPJ_BASE = :base AND AMBIENTE = 'PRODUCAO_RESTRITA' AND SITUACAO = 'CONCLUIDA' LIMIT 1`, { base: c.base });
		if (!restrita) {
			throw new ErroCredencial(422, `O CNPJ ${c.base} ainda não tem uma validação concluída na produção restrita. Rode antes a validação na produção restrita (sem falhas) e depois a de Produção.`, { sem_restrita: true });
		}
	}
	if (!cliente.liberado(opcoes.env)) throw new ErroCredencial(409, 'A busca na Receita está desligada neste servidor. Fale com o suporte da MaestriaTech para liberar (CBS_LIBERADO).', { desligado: true });
	await licenca.exigir(c.base, { env: opcoes.env, Erro: ErroCredencial });
	const id = await b.emTransacao(null, async (tr) => {
		// Uma por vez por raiz: a linha da configuração segura quem chega junto
		await b.consultar(`SELECT ID FROM ${PRI}.credito_ibscbs_configuracao WHERE CNPJ_BASE = :base FOR UPDATE`, { base: c.base }, tr);
		const [aberta] = await b.consultar(`SELECT ID FROM ${PRI}.cbs_validacao WHERE CNPJ_BASE = :base AND SITUACAO = 'EM_ANDAMENTO' LIMIT 1`, { base: c.base }, tr);
		if (aberta) throw new ErroCredencial(409, `Já há uma validação em andamento para o CNPJ ${c.base} (nº ${aberta.ID}). Aguarde terminar.`, { validacao: Number(aberta.ID) });
		const novo = await b.inserir(`INSERT INTO ${PRI}.cbs_validacao (CNPJ_BASE, AMBIENTE, ${comModo ? 'MODO, ' : ''}SITUACAO, INICIADA_EM, INICIADA_POR)
			VALUES (:base, :ambiente, ${comModo ? ':modo, ' : ''}'EM_ANDAMENTO', NOW(), :u)`, { base: c.base, ambiente: t.ambiente, modo, u: Number(req.userId) || null }, tr);
		// O modo somente leitura não tem os passos de DARF (nem como PULADO)
		for (const p of regras.passosDoModo(modo)) {
			await b.inserir(`INSERT INTO ${PRI}.cbs_validacao_passo (VALIDACAO_ID, PASSO, SITUACAO) VALUES (:id, :passo, 'PENDENTE')`, { id: novo, passo: p.passo }, tr);
		}
		return Number(novo);
	});
	// Segundo plano: o contexto da requisição (empresa) segue com a promessa
	if (opcoes.segundoPlano !== false) setImmediate(() => { executar(id, opcoes).catch((e) => console.error(`[validação CBS] ${id}:`, e.message)); });
	return { id, base: c.base, nome: c.nome, ambiente: t.ambiente, modo };
}

const numero = (x) => (x === null || x === undefined ? null : Number(x));

/** Passo para a tela. medias: Map(passo → média dos segundos dos passos OK nas validações anteriores) — decisão 11. */
const passoTela = (p, medias = new Map()) => {
	const est = regras.estimativa(medias.get(p.PASSO), p.ESTIMADO_SEGUNDOS);
	return {
		passo: p.PASSO, rotulo: regras.ROTULOS_PASSO[p.PASSO] || p.PASSO, situacao: p.SITUACAO, situacao_rotulo: regras.SITUACOES_PASSO[p.SITUACAO], inicio: p.INICIO || null, fim: p.FIM || null,
		segundos: numero(p.SEGUNDOS), estimado_segundos: est.segundos, estimado_origem: est.origem, estimado_receita: numero(p.ESTIMADO_SEGUNDOS),
		http: numero(p.HTTP), mensagem: p.MENSAGEM || '', tamanho: Number(p.TAMANHO) || 0,
	};
};

/**
 * Média dos segundos dos passos OK de cada passo nas validações anteriores da mesma raiz e do mesmo ambiente (as
 * concluídas antes desta): Map(passo → segundos).
 */
async function mediasAnteriores(v) {
	const linhas = await b.consultar(`SELECT P.PASSO, AVG(P.SEGUNDOS) MEDIA FROM ${PRI}.cbs_validacao_passo P JOIN ${PRI}.cbs_validacao V ON V.ID = P.VALIDACAO_ID
		WHERE V.CNPJ_BASE = :base AND V.AMBIENTE = :ambiente AND V.ID < :id AND P.SITUACAO = 'OK' AND P.SEGUNDOS IS NOT NULL GROUP BY P.PASSO`,
	{ base: v.CNPJ_BASE, ambiente: v.AMBIENTE, id: Number(v.ID) }).catch(() => []);
	return new Map(linhas.filter((l) => Number(l.MEDIA) > 0).map((l) => [l.PASSO, Number(l.MEDIA)]));
}

const validacaoTela = (v) => {
	const modo = v.MODO || 'PRODUCAO_RESTRITA';
	return {
		id: Number(v.ID), situacao: v.SITUACAO, situacao_rotulo: regras.SITUACOES_VALIDACAO[v.SITUACAO], ambiente: v.AMBIENTE, modo, modo_rotulo: (regras.MODOS[modo] || {}).rotulo || modo,
		iniciada_em: v.INICIADA || null, concluida_em: v.CONCLUIDA || null, iniciada_por: v.POR || '',
	};
};

/** GET .../validacao: a última validação da raiz com os passos (sem as respostas). null se nunca validou. */
async function ultima(req, base) {
	await exigir();
	const c = await configuracao.ler(req, base);
	const [l] = await b.consultar(`SELECT MAX(ID) id FROM ${PRI}.cbs_validacao WHERE CNPJ_BASE = :base`, { base: c.base });
	if (!l || !l.id) return null;
	const v = await lerValidacao(Number(l.id));
	// Ninguém conduzindo (o servidor reiniciou): retoma daqui
	if (v.SITUACAO === 'EM_ANDAMENTO' && !conduzindo.has(chaveConducao(v.ID))) setImmediate(() => { conduzir(Number(v.ID)).catch(() => {}); });
	const medias = await mediasAnteriores(v);
	return { ...validacaoTela(v), base: c.base, passos: (await lerPassos(Number(v.ID))).map((p) => passoTela(p, medias)) };
}

/** GET .../validacao/:id/relatorio: passos com as respostas brutas (já sem token, segredo e URL assinada). */
async function relatorio(req, base, id) {
	await exigir();
	const c = await configuracao.ler(req, base);
	const v = await lerValidacao(Number(id) || 0);
	if (!v || v.CNPJ_BASE !== c.base) throw new ErroCredencial(404, 'Validação não encontrada.');
	const passos = await lerPassos(Number(v.ID), { resposta: true });
	const medias = await mediasAnteriores(v);
	const t = validacaoTela(v);
	return {
		relatorio: 'Validação da integração da CBS com a Receita', gerado_em: configuracao.iso(new Date()), base: c.base, nome: c.nome, modo: t.modo, validacao: t,
		passos: passos.map((p) => ({ ...passoTela(p, medias), tiquete: p.TIQUETE || null, resposta: regras.respostaRelatorio(p.RESPOSTA) })),
		observacao: 'Sem o token, o ClientId, o ClientSecret e as URLs assinadas: os endereços das respostas da Receita aparecem como [endereço omitido].',
	};
}

/** Resumo da última validação de cada raiz (tela Configurar): Map(base → { id, situacao, situacao_rotulo, iniciada_em, concluida_em }). */
async function resumos(bases) {
	if (!bases.length || !(await existe())) return new Map();
	const comModo = await temModo();
	const linhas = await b.consultar(`SELECT ID, CNPJ_BASE, SITUACAO, ${comModo ? 'MODO' : "'PRODUCAO_RESTRITA' MODO"}, DATE_FORMAT(INICIADA_EM, ${FMT}) INICIADA, DATE_FORMAT(CONCLUIDA_EM, ${FMT}) CONCLUIDA FROM ${PRI}.cbs_validacao
		WHERE ID IN (SELECT MAX(ID) FROM ${PRI}.cbs_validacao WHERE CNPJ_BASE IN (:bases) GROUP BY CNPJ_BASE)`, { bases });
	return new Map(linhas.map((l) => [l.CNPJ_BASE, {
		id: Number(l.ID), situacao: l.SITUACAO, situacao_rotulo: regras.SITUACOES_VALIDACAO[l.SITUACAO], modo: l.MODO || 'PRODUCAO_RESTRITA', iniciada_em: l.INICIADA, concluida_em: l.CONCLUIDA || null,
	}]));
}

/** Conferência de 5 em 5 minutos (debito_cbs/cron.js): avança as validações em andamento que ninguém está conduzindo. */
async function acompanhar(opcoes = {}) {
	if (!(await existe())) return 0;
	const linhas = await b.consultar(`SELECT ID FROM ${PRI}.cbs_validacao WHERE SITUACAO = 'EM_ANDAMENTO' LIMIT 10`);
	for (const l of linhas) {
		if (conduzindo.has(chaveConducao(l.ID))) continue;
		try { await avancar(Number(l.ID), opcoes); } catch (e) { console.error(`[validação CBS] ${l.ID}:`, e.message); }
	}
	return linhas.length;
}

/** Chamado por cliente.baixar com o arquivo de um tíquete: guarda a resposta no passo da validação desse tíquete. Nunca lança. */
async function aoBaixar(tiquete, texto) {
	try {
		if (!tiquete || !(await existe())) return false;
		const [p] = await b.consultar(`SELECT ID FROM ${PRI}.cbs_validacao_passo WHERE TIQUETE = :tiquete AND SITUACAO = 'EM_ANDAMENTO' LIMIT 1`, { tiquete: String(tiquete).slice(0, 100) });
		if (!p) return false;
		await b.executar(`UPDATE ${PRI}.cbs_validacao_passo SET RESPOSTA = :r WHERE ID = :id`, { id: p.ID, r: regras.limparResposta(texto) });
		return true;
	} catch (e) {
		console.error('[validação CBS] resposta:', e.message);
		return false;
	}
}

module.exports = { iniciar, executar, avancar, conduzir, finalizar, ultima, relatorio, resumos, acompanhar, aoBaixar, notaAguardando, BUSCAS, DARFS };
