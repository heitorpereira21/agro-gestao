import React, { useState } from 'react';
import {
  HelpCircle,
  Lock,
  MapPin,
  Phone,
  ShieldCheck,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { Button, Modal } from '../ui/Primitives';

const LOGIN_HERO_IMAGE = '/src/assets/images/login_agro_hero_1793033012673.jpg';

export const LoginView: React.FC = () => {
  const { signInWithGoogle, authError, authCooldownSeconds } = useApp();
  const [submitting, setSubmitting] = useState(false);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const handleLogin = async () => {
    setSubmitting(true);
    try {
      await signInWithGoogle();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f8faf9] flex flex-col lg:grid lg:grid-cols-12 items-stretch">
      <div className="relative lg:col-span-7 bg-[#0f3920] text-white flex flex-col justify-between overflow-hidden min-h-[280px] lg:min-h-screen">
        {!heroImgFailed && (
          <img
            src={LOGIN_HERO_IMAGE}
            alt="Instalação leiteira moderna em Minas Gerais atendida pela Agro Real"
            referrerPolicy="no-referrer"
            onError={() => setHeroImgFailed(true)}
            className="absolute inset-0 w-full h-full object-cover opacity-55"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#092414]/95 via-[#0f3920]/70 to-[#092414]/60" />

        <div className="relative z-10 p-6 sm:p-10 lg:p-12">
          <span className="text-lg sm:text-xl font-bold tracking-tight text-white font-display">
            Agro Real Gestão
          </span>
        </div>

        <div className="relative z-10 p-6 sm:p-10 lg:p-12 max-w-2xl">
          <p className="text-xs font-medium text-emerald-200 tracking-wide mb-3">
            Revendedor Autorizado DELAVAL · Representante Comercial CRV LAGOA
          </p>
          <h1
            className="text-2xl sm:text-4xl font-bold text-white leading-tight font-display"
            style={{ textWrap: 'balance' }}
          >
            Gestão comercial integrada de pedidos, estoque e faturamento no campo e na matriz.
          </h1>
          <p className="text-sm sm:text-base text-slate-200 mt-4 leading-relaxed max-w-xl">
            Plataforma corporativa da Agro Real Comércio e Representação Agropecuária para emissão
            ágil de pedidos pelos vendedores no celular, controle rastreável de saldo e conferência
            centralizada de faturamento.
          </p>

          <div className="mt-8 pt-6 border-t border-white/15 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-200">
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
              Rodovia BR-040, KM 794, Juiz de Fora — MG
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Phone className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
              (32) 99955-8451
            </span>
          </div>
        </div>
      </div>

      <div className="lg:col-span-5 flex flex-col justify-center px-6 py-10 sm:px-12 lg:px-16 bg-white">
        <div className="w-full max-w-md mx-auto">
          <div className="mb-8">
            <h2 className="text-2xl font-bold text-slate-900 font-display">
              Acesso Restrito à Equipe
            </h2>
            <p className="text-sm text-slate-600 mt-2 leading-relaxed">
              Entre com sua conta corporativa verificada para acessar seu perfil operacional
              (Administrador, Vendedor, Estoquista ou Faturamento).
            </p>
          </div>

          {authError && (
            <div
              role="alert"
              className="mb-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 leading-relaxed"
            >
              {authError}
            </div>
          )}

          <div className="space-y-4">
            <Button
              type="button"
              size="lg"
              onClick={handleLogin}
              disabled={submitting || authCooldownSeconds > 0}
              className="w-full justify-center text-sm font-semibold h-12"
            >
              <Lock className="w-4 h-4" />
              {authCooldownSeconds > 0
                ? `Aguarde ${authCooldownSeconds}s para nova tentativa`
                : submitting
                  ? 'Autenticando com segurança...'
                  : 'Entrar com Conta Google Verificada'}
            </Button>

            <button
              type="button"
              onClick={() => setRecoveryOpen(true)}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
            >
              <HelpCircle className="w-3.5 h-3.5" />
              Recuperação de acesso e instruções para novos vendedores
            </button>
          </div>

          <div className="mt-10 pt-6 border-t border-slate-200 space-y-3 text-xs text-slate-500">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[#14532d] shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                Sessões autenticadas com verificação de identidade no servidor, segregação de
                carteira por vendedor e registro imutável em trilha de auditoria.
              </p>
            </div>
          </div>
        </div>
      </div>

      <Modal
        open={recoveryOpen}
        onClose={() => setRecoveryOpen(false)}
        title="Recuperação de Acesso e Credenciamento"
        subtitle="Procedimentos de segurança da Agro Real Gestão"
      >
        <div className="space-y-4 text-sm text-slate-700 leading-relaxed">
          <div>
            <h3 className="font-semibold text-slate-900">1. Recuperação de Senha ou Conta</h3>
            <p className="mt-1 text-xs text-slate-600">
              A autenticação utiliza identidade Google verificada (sem armazenamento de senhas em
              texto puro). Caso tenha esquecido sua senha ou trocado de celular, utilize o fluxo
              oficial de recuperação de conta Google em{' '}
              <span className="font-mono text-slate-800">accounts.google.com/signin/recovery</span>.
            </p>
          </div>
          <div>
            <h3 className="font-semibold text-slate-900">
              2. Liberação dos Quatro Vendedores, Estoque e Faturamento
            </h3>
            <p className="mt-1 text-xs text-slate-600">
              O Administrador cadastra o e-mail de cada colaborador no módulo{' '}
              <strong>Usuários e Permissões</strong> definindo função e alçada comercial. No
              primeiro login com esse e-mail, o sistema vincula automaticamente o UID autenticado ao
              perfil autorizado.
            </p>
          </div>
          <div>
            <h3 className="font-semibold text-slate-900">3. Suporte Administrativo Agro Real</h3>
            <p className="mt-1 text-xs text-slate-600">
              Em caso de substituição de e-mail corporativo ou bloqueio operacional, contate a
              administração na Matriz BR-040 KM 794 pelo telefone{' '}
              <span className="font-mono font-medium text-slate-900">(32) 99955-8451</span>.
            </p>
          </div>
          <div className="pt-3 border-t border-slate-100 flex justify-end">
            <Button type="button" variant="outline" onClick={() => setRecoveryOpen(false)}>
              Entendi
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
