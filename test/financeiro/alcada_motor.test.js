// Regras puras do motor de alçadas (sem banco): faixa de valor, quem decide a etapa e o hash da trilha
const motor = require('../../services/financeiro/alcada/motor');

const { indicePorValor, hashDaLinha } = motor._internos;
const NIVEIS = [
	{ id: 1, codigo: 'N1', ordem: 1, valor_min: 0, valor_max: 5000 },
	{ id: 2, codigo: 'N2', ordem: 2, valor_min: 5000.01, valor_max: 20000 },
	{ id: 3, codigo: 'N3', ordem: 3, valor_min: 20000.01, valor_max: 0 },
];

describe('nível pelo valor', () => {
	test('cada faixa', () => {
		expect(indicePorValor(NIVEIS, 100)).toBe(0);
		expect(indicePorValor(NIVEIS, 5000)).toBe(0);
		expect(indicePorValor(NIVEIS, 5000.01)).toBe(1);
		expect(indicePorValor(NIVEIS, 20000)).toBe(1);
		expect(indicePorValor(NIVEIS, 84320)).toBe(2);
	});
	test('faixas com buraco: o maior nível cujo mínimo o valor alcança', () => {
		const comBuraco = [{ ...NIVEIS[0], valor_max: 1000 }, { ...NIVEIS[1], valor_min: 2000 }, NIVEIS[2]];
		expect(indicePorValor(comBuraco, 1500)).toBe(0);
		expect(indicePorValor(comBuraco, 2500)).toBe(1);
	});
});

describe('quem decide a etapa', () => {
	const etapaN1 = { nivel_id: 1, ordem: 1 };
	const etapaN3 = { nivel_id: 3, ordem: 3 };
	test('aprovador do próprio nível', () => {
		const meus = [{ nivel: NIVEIS[0], plena: false }];
		expect(motor.vinculoParaEtapa(meus, etapaN1).nivel.codigo).toBe('N1');
		expect(motor.vinculoParaEtapa(meus, etapaN3)).toBeNull();
	});
	test('plena decide etapas abaixo do próprio nível; compartilhada não', () => {
		expect(motor.vinculoParaEtapa([{ nivel: NIVEIS[1], plena: true }], etapaN1).nivel.codigo).toBe('N2');
		expect(motor.vinculoParaEtapa([{ nivel: NIVEIS[1], plena: false }], etapaN1)).toBeNull();
		expect(motor.vinculoParaEtapa([{ nivel: NIVEIS[1], plena: true }], etapaN3)).toBeNull();
	});
	test('prefere o vínculo do próprio nível ao pleno de cima', () => {
		const meus = [{ nivel: NIVEIS[2], plena: true }, { nivel: NIVEIS[0], plena: false }];
		expect(motor.vinculoParaEtapa(meus, etapaN1).nivel.codigo).toBe('N1');
	});
});

describe('hash da trilha', () => {
	const linha = {
		HASH_ANTERIOR: 'a'.repeat(64), PAGAR_ID: 10, CICLO: 1, ACAO: 'APROVOU', NIVEL_ID: 2, USUARIO_ID: 3, TITULAR_ID: 0, ORIGEM: 'APP',
		DISPOSITIVO: 'iPhone', IP: '10.0.0.1', DATA_HORA: '2026-11-08 10:00:00', VALOR: 12480.5, FORNECEDOR: 7, FORNECEDOR_NOME: 'Elétrica Sul',
		MOTIVO: '', DETALHE: null, ASSINATURA: '',
	};
	test('determinístico e sensível a qualquer campo', () => {
		const h = hashDaLinha(linha);
		expect(h).toMatch(/^[0-9a-f]{64}$/);
		expect(hashDaLinha({ ...linha })).toBe(h);
		expect(hashDaLinha({ ...linha, VALOR: 12480.51 })).not.toBe(h);
		expect(hashDaLinha({ ...linha, HASH_ANTERIOR: 'b'.repeat(64) })).not.toBe(h);
		expect(hashDaLinha({ ...linha, USUARIO_ID: 4 })).not.toBe(h);
	});
	test('data vinda do banco como Date ou texto dá o mesmo hash quando o texto é igual', () => {
		expect(hashDaLinha({ ...linha, DATA_HORA: '2026-11-08 10:00:00.000' })).toBe(hashDaLinha(linha));
	});
});

describe('etapa 3: push, anexos e PIN', () => {
	const crypto = require('crypto');
	test('JWT da conta de serviço do Firebase assinado em RS256', () => {
		const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
		const conta = { client_email: 'svc@projeto.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }), project_id: 'p' };
		const jwt = require('../../services/financeiro/alcada/push')._internos.jwtDaConta(conta, 1000);
		const [cab, corpo, sig] = jwt.split('.');
		expect(JSON.parse(Buffer.from(cab, 'base64url'))).toEqual({ alg: 'RS256', typ: 'JWT' });
		const c = JSON.parse(Buffer.from(corpo, 'base64url'));
		expect(c).toMatchObject({ iss: conta.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', iat: 1000, exp: 4600 });
		expect(crypto.createVerify('RSA-SHA256').update(`${cab}.${corpo}`).verify(publicKey, Buffer.from(sig, 'base64url'))).toBe(true);
	});
	test('tipo do anexo pelo conteúdo', () => {
		const { mimeDoConteudo } = require('../../services/financeiro/alcada/anexos')._internos;
		expect(mimeDoConteudo(Buffer.from('%PDF-1.4'), 'Word')).toBe('application/pdf');
		expect(mimeDoConteudo(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
		expect(mimeDoConteudo(Buffer.from('<?xml version'))).toBe('application/xml');
		expect(mimeDoConteudo(null, 'Imagem')).toBe('image/jpeg');
	});
	test('PIN com sal: mesmo PIN e sal dão o mesmo hash; sal diferente, outro', () => {
		const { hashPin, listaTitulos } = require('../../services/financeiro/alcada/assinatura')._internos;
		expect(hashPin('482915', 'a')).toBe(hashPin('482915', 'a'));
		expect(hashPin('482915', 'a')).not.toBe(hashPin('482915', 'b'));
		expect(listaTitulos([3, '1', 3, 0, -2])).toEqual([1, 3]);
	});
});
