const b = require('../dfe/banco');
const notificacao = require('../../../utils/notificacao');
const filiais = require('../../../utils/filiais_usuario');
const { PRI, PUB, existe, estrutura } = require('./estrutura');
const regras = require('./regras');
const consulta = require('./consulta');
const parametros = require('./parametros');
const email = require('./email');

/*
 * Rotinas dos alertas da CBS (agendadas em debito_cbs/cron.js, decisões 8, 9, 11 e 12 de docs/fiscal/painel_cbs.md):
 *   - novaTentativa (12:00 e 18:00): repete a busca automática que falhou hoje, só a API que falhou, só com cota e sem
 *     nenhuma concluída ou em andamento hoje;
 *   - creditoTravado (segunda 08:00): por empresa, o total parado há mais dos dias do parâmetro, para quem tem 1052.01;
 *   - fechamento (08:00, no dia do parâmetro): período anterior com divergências pendentes ou saldo devedor sem DARF,
 *     para quem tem 1060.01, uma vez por período e empresa;
 *   - resumo (08:00): um aviso por usuário com os motivos de atenção das telas que ele consulta e das filiais liberadas,
 *     só quando há novidade desde o último resumo (motivo novo ou que aumentou).
 * Os avisos críticos continuam imediatos nas rotinas de cada tela.
 */

const CODIGOS = ['1052.01', '1060.01', '1063.01'];

/** Usuários ativos com alguma tela da CBS (ou supervisores): [{ codigo, supervisor, permissoes: Set }]. */
async function usuarios() {
	const linhas = await b.consultar(`SELECT V.CODIGO u, V.SUPERVISOR s, P.OPCOES c FROM ${PUB}.cad_vend V LEFT JOIN ${PRI}.permissoes P ON P.VENDEDOR = V.CODIGO AND P.OPCOES IN (:codigos)
		WHERE V.ATIVO = 'S' AND IFNULL(V.BLOQUEADO, 'N') <> 'S' AND (V.SUPERVISOR = 'S' OR P.OPCOES IS NOT NULL)`, { codigos: CODIGOS });
	const mapa = new Map();
	for (const l of linhas) {
		const u = Number(l.u);
		if (!(u > 0)) continue;
		if (!mapa.has(u)) mapa.set(u, { codigo: u, supervisor: String(l.s || '').trim().toUpperCase() === 'S', permissoes: new Set() });
		if (l.c) mapa.get(u).permissoes.add(l.c);
	}
	return [...mapa.values()];
}

const pode = (u) => async (codigo) => u.supervisor || u.permissoes.has(codigo);
const reqDe = (u) => ({ userId: u.codigo, supervisor: u.supervisor ? 'S' : 'N' });

/** Painel como o usuário vê (as telas que ele consulta e as filiais liberadas a ele). */
const painelDe = (u, agora) => consulta.montar({ req: reqDe(u), pode: pode(u), agora });

/** Resumo diário de atenção (decisão 12). Devolve quantos avisos saíram. */
async function resumo(agora = consulta.agoraLocal()) {
	if (!(await existe())) return 0;
	let enviados = 0;
	for (const u of await usuarios()) {
		if (!CODIGOS.some((c) => u.supervisor || u.permissoes.has(c))) continue;
		try {
			const painel = await painelDe(u, agora);
			const atuais = regras.resumo(painel.empresas);
			const anteriores = new Map((await b.consultar(`SELECT MOTIVO motivo, QUANTIDADE quantidade, VALOR valor FROM ${PRI}.cbs_alerta_resumo WHERE USUARIO_ID = :u`, { u: u.codigo }))
				.map((l) => [l.motivo, l]));
			if (atuais.length && regras.novidade(atuais, anteriores)) {
				const aviso = {
					tipo: 'AVISO', titulo: regras.tituloResumo(atuais), situacao: 'P', link: regras.LINKS.PAINEL,
					mensagem: atuais.map((m) => m.texto).join('\n'),
				};
				const id = await notificacao.criar(u.codigo, aviso);
				enviados += 1;
				// E-mail (docs/fiscal/email_alertas_cbs.md): só as empresas liberadas a ele com o envio ligado
				const daPessoa = (d) => regras.resumo(painel.empresas.filter((e) => d.empresas.some((x) => x.filial === e.filial)));
				await email.aoCriarAviso(u.codigo, id, aviso, {
					alerta: 'RESUMO', email: { linhas: (d) => daPessoa(d).map((m) => m.texto), titulo: (d) => regras.tituloResumo(daPessoa(d)) },
				});
			}
			// Guarda o que o usuário tem hoje: só o que aumentar (ou aparecer) depois volta a avisar
			const motivos = atuais.map((m) => m.motivo);
			await b.executar(`DELETE FROM ${PRI}.cbs_alerta_resumo WHERE USUARIO_ID = :u${motivos.length ? ' AND MOTIVO NOT IN (:motivos)' : ''}`, { u: u.codigo, motivos });
			for (const m of atuais) {
				await b.executar(`INSERT INTO ${PRI}.cbs_alerta_resumo (USUARIO_ID, MOTIVO, QUANTIDADE, VALOR, ENVIADO_EM) VALUES (:u, :motivo, :q, :v, NOW())
					ON DUPLICATE KEY UPDATE QUANTIDADE = VALUES(QUANTIDADE), VALOR = VALUES(VALOR), ENVIADO_EM = VALUES(ENVIADO_EM)`, { u: u.codigo, motivo: m.motivo.slice(0, 80), q: m.quantidade, v: m.valor });
			}
		} catch (e) { console.error(`[painel CBS] resumo do usuário ${u.codigo}:`, e.message); }
	}
	return enviados;
}

/** Crédito travado (decisão 9): um aviso por empresa com o total parado, para quem tem 1052.01 e a filial liberada. */
async function creditoTravado(agora = consulta.agoraLocal()) {
	if (!(await existe())) return 0;
	const painel = await consulta.montar({ req: null, pode: async () => true, agora });
	const comTravado = painel.empresas.filter((e) => e.creditos && e.creditos.travado && e.creditos.travado.total > 0);
	if (!comTravado.length) return 0;
	const destino = (await usuarios()).filter((u) => u.supervisor || u.permissoes.has('1052.01'));
	let n = 0;
	for (const e of comTravado) {
		const t = e.creditos.travado;
		const maior = t.fornecedores[0];
		const aviso = {
			tipo: 'AVISO', titulo: 'Créditos de CBS: crédito travado', situacao: 'P', link: regras.LINKS.CREDITOS,
			mensagem: `${String(e.filial).padStart(2, '0')} - ${e.nome}: ${regras.brl(t.total)} de crédito da CBS parados há mais de ${t.dias} dias em "Aguardando o fornecedor", com ${t.fornecedores.length} ${t.fornecedores.length === 1 ? 'fornecedor' : 'fornecedores'}`
				+ `${maior ? ` (o maior: ${maior.nome || maior.cnpj}, ${regras.brl(maior.valor)})` : ''}. Cobre o fornecedor ou pague a CBS no lugar dele em Créditos de CBS/IBS > Gerar DARF.`,
		};
		const usuarios = [];
		for (const u of destino) if (await filiais.liberada(reqDe(u), e.filial)) usuarios.push(u.codigo);
		// E-mail sem o nome do maior fornecedor (decisão 7 de docs/fiscal/email_alertas_cbs.md)
		const conteudo = {
			titulo: aviso.titulo, link: aviso.link,
			linhas: [`${String(e.filial).padStart(2, '0')} - ${e.nome}: ${regras.brl(t.total)} de crédito da CBS parados há mais de ${t.dias} dias em "Aguardando o fornecedor", com ${t.fornecedores.length} ${t.fornecedores.length === 1 ? 'fornecedor' : 'fornecedores'}.`,
				'Cobre o fornecedor ou pague a CBS no lugar dele em Créditos de CBS/IBS > Gerar DARF.'],
		};
		n += await email.avisar(usuarios, aviso, { alerta: 'TRAVADO', filial: e.filial, email: conteudo });
		await email.adicionais(e.filial, 'TRAVADO', conteudo);
	}
	return n;
}

/**
 * Fechamento do período (decisão 11): no dia do parâmetro de cada empresa, o período anterior com divergências
 * pendentes (débitos e créditos emitidos no período) ou saldo devedor segundo a Receita sem DARF gerado.
 */
async function fechamento(agora = consulta.agoraLocal()) {
	if (!(await existe())) return 0;
	const e = await estrutura();
	const dia = Number(agora.data.slice(8, 10));
	const emp = await consulta.empresas(null);
	const params = await parametros.ler(emp.todas.map((x) => x.filial));
	const doDia = emp.todas.filter((x) => params.get(x.filial).dia_fechamento === dia);
	if (!doDia.length) return 0;
	const periodo = regras.periodoAnterior(agora.data);
	const de = `${periodo}-01`;
	const ate = regras.somarDias(regras.mes(agora.data, 0), -1);
	const bases = [...new Set(doDia.map((x) => x.base))];
	const contar = (linhas, campo = 'n') => { const m = new Map(); for (const l of linhas) { const f = consulta.filialDa(l, emp); if (f !== null) m.set(f, (m.get(f) || 0) + Number(l[campo])); } return m; };
	let debDiv = new Map();
	let saldo = new Map();
	if (e.debitos) {
		const cat = require('../debito_cbs/catalogo');
		const x = cat.expressoes();
		debDiv = contar(await b.consultar(`SELECT T.base, T.filial, COUNT(*) n FROM (SELECT D.CNPJ_BASE base, D.FILIAL filial, ${x.situacao} situacao, ${x.pendente} pendente ${cat.origem()}
			WHERE D.CNPJ_BASE IN (:bases) AND D.EMISSAO BETWEEN :de AND :ate) T WHERE T.pendente = 'S' AND T.situacao IN (:div) GROUP BY T.base, T.filial`,
		{ bases, de, ate, div: require('../debito_cbs/regras').DIVERGENTES }));
		saldo = contar(await b.consultar(`SELECT D.CNPJ_BASE base, D.FILIAL filial, SUM(O.SALDO_DEVEDOR) n FROM ${PRI}.debito_cbs_oficial O JOIN ${PRI}.debito_cbs_documento D ON D.ID = O.DOCUMENTO_ID
			WHERE D.CNPJ_BASE IN (:bases) AND O.PERIODO = :de GROUP BY D.CNPJ_BASE, D.FILIAL`, { bases, de }), 'n');
	}
	const cat = require('../credito_ibscbs/catalogo');
	const ec = await require('../credito_ibscbs/estrutura').estrutura();
	const xc = cat.expressoes('CBS', ec);
	const credDiv = contar(await b.consultar(`SELECT T.base, T.filial, COUNT(*) n FROM (SELECT D.CNPJ_BASE base, D.FILIAL filial, ${xc.situacao} situacao ${cat.origem('CBS', ec)}
		WHERE D.CNPJ_BASE IN (:bases) AND (D.TIPO = 'AQUISICAO' OR ${xc.apurado} <> 0) AND D.EMISSAO BETWEEN :de AND :ate) T WHERE T.situacao IN (:div) GROUP BY T.base, T.filial`,
	{ bases, de, ate, div: regras.CREDITOS_ATENCAO }));
	const comDarf = new Set(e.darf ? (await b.consultar(`SELECT DISTINCT CNPJ_BASE base FROM ${PRI}.cbs_darf WHERE TIPO = 'CONTRIBUINTE' AND PERIODO = :de AND SITUACAO IN ('SOLICITADO', 'GERADO', 'VENCIDO', 'PAGO')`, { de })).map((l) => l.base) : []);
	const destino = (await usuarios()).filter((u) => u.supervisor || u.permissoes.has('1060.01'));
	const mesAno = `${periodo.slice(5, 7)}/${periodo.slice(0, 4)}`;
	let n = 0;
	for (const x of doDia) {
		const partes = [];
		if (debDiv.get(x.filial)) partes.push(`${debDiv.get(x.filial)} ${debDiv.get(x.filial) === 1 ? 'documento' : 'documentos'} com divergência pendente em Débitos de CBS`);
		if (credDiv.get(x.filial)) partes.push(`${credDiv.get(x.filial)} ${credDiv.get(x.filial) === 1 ? 'nota' : 'notas'} com divergência em Créditos de CBS/IBS`);
		if (regras.r2(saldo.get(x.filial)) > 0 && !comDarf.has(x.base)) partes.push(`saldo devedor de ${regras.brl(saldo.get(x.filial))} segundo a Receita sem DARF gerado`);
		if (!partes.length) continue;
		// Uma vez por período e empresa (USUARIO_ID 0 = controle da rotina)
		const marcou = await b.executar(`INSERT IGNORE INTO ${PRI}.cbs_alerta_resumo (USUARIO_ID, MOTIVO, QUANTIDADE, VALOR, ENVIADO_EM) VALUES (0, :m, 1, 0, NOW())`, { m: `FECHAMENTO:${x.filial}:${periodo}` });
		if (!marcou) continue;
		const aviso = {
			tipo: 'AVISO', titulo: `CBS: fechamento de ${mesAno} com pendências`, situacao: 'P', link: regras.LINKS.DEBITOS,
			mensagem: `${String(x.filial).padStart(2, '0')} - ${x.nome}: o período ${mesAno} ainda tem ${partes.join('; ')}. Confira antes do prazo de contestação da apuração assistida na Receita.`,
		};
		const usuarios = [];
		for (const u of destino) if (await filiais.liberada(reqDe(u), x.filial)) usuarios.push(u.codigo);
		n += await email.avisar(usuarios, aviso, { alerta: 'FECHAMENTO', filial: x.filial });
		await email.adicionais(x.filial, 'FECHAMENTO', { titulo: aviso.titulo, linhas: [aviso.mensagem], link: aviso.link });
	}
	return n;
}

/**
 * Nova tentativa das buscas automáticas que falharam hoje (decisão 8). Só a API que falhou, só com cota, sem nenhuma
 * concluída ou em andamento hoje e com a credencial aceita. Devolve [{ base, api, id? , erro? }].
 */
async function novaTentativa() {
	if (!(await existe())) return [];
	const e = await estrutura();
	const configs = await b.consultar(`SELECT CNPJ_BASE base FROM ${PRI}.credito_ibscbs_configuracao
		WHERE AGENDADO = 'S' AND CLIENT_ID IS NOT NULL AND CLIENT_SECRET IS NOT NULL AND CREDENCIAL_RECUSADA_EM IS NULL`);
	const bases = configs.map((c) => c.base);
	if (!bases.length) return [];
	const estado = await consulta.estadoBuscas(bases, e);
	const solicitar = {
		CREDITOS: (base) => require('../credito_ibscbs/receita').solicitar(base, { origem: 'AUTOMATICA' }),
		DEBITOS: (base) => require('../debito_cbs/receita').solicitar(base, { origem: 'AUTOMATICA' }),
		PAGAMENTOS: (base) => require('../pagamento_cbs/receita').solicitarApi(base, 'PAGAMENTOS', { origem: 'AUTOMATICA' }),
		RECOLHIMENTOS: (base) => require('../pagamento_cbs/receita').solicitarApi(base, 'RECOLHIMENTOS', { origem: 'AUTOMATICA' }),
	};
	const resultados = [];
	for (const base of bases) {
		// Raiz sem contrato da Apuração CBS: sem nova tentativa, em silêncio (docs/fiscal/fase3_cbs.md)
		if (!(await require('../credito_ibscbs/licenca').contratada(base))) continue;
		for (const [api, s] of Object.entries(estado.get(base) || {})) {
			if (!s.falhasAutomaticasHoje || s.concluidasHoje || s.abertasHoje || s.usadas >= regras.BUSCAS_POR_DIA) continue;
			try { resultados.push({ base, api, ...(await solicitar[api](base)) }); } catch (erro) {
				resultados.push({ base, api, erro: erro.message });
				console.error(`[painel CBS] nova tentativa (${api}, ${base}):`, erro.message);
			}
		}
	}
	return resultados;
}

/** Rotina das 08:00: resumo diário (e o dos e-mails adicionais) e, no dia do parâmetro, o fechamento do período. */
async function rodadaManha(agora = consulta.agoraLocal()) {
	const n = await fechamento(agora).catch((e) => { console.error('[painel CBS] fechamento:', e.message); return 0; });
	const r = await resumo(agora);
	await email.resumoAdicionais(agora);
	return n + r;
}

module.exports = { usuarios, resumo, creditoTravado, fechamento, novaTentativa, rodadaManha, painelDe };
